import {HUB_COMMAND_REPLAY_WINDOW_MS, HubApiClient} from "./hub-api-client.js";
import {applyJsonPatch, diffJson, getJsonPatchesWithDocumentValues, rebaseJsonChanges} from "./hub-json-patch.js";
import {stripCarryAuthority, withRootCarryWrite} from "./hub-carry-authority.js";
import {HubBroadcastSync} from "./hub-broadcast-sync.js";
import {CHARACTER_OPERATION_LEGS, getCharacterOperationRouting, getOperationLegKey} from "./hub-character-operation-events.js";
import {getCharacterDocumentWithoutDeterministicItemAliases} from "./hub-inventory-equivalence.js";
import {
	CHARACTER_ACCESS_MODES,
	getCanonicalCharacterWithOperationWatermark,
	getCanonicalProjectionAccess,
} from "./hub-character-view.js";
import {
	BoundedIdSet,
	COVERAGE_VERSION,
	RECONCILE_STATUS,
	TRACK_DECISION,
	createCoverage,
	deserializeCoverage,
	markCoverageOperationLeg,
	planOperationLeg,
	serializeCoverage,
} from "./hub-character-operation-reconciler.js";

const _PENDING_RESYNC_LIMIT = 64;
const _RESYNC_PAGE_LIMIT = 200;
const _RESYNC_MAX_PAGES = 50;
const _RECOVERY_COMMAND_QUEUE_VERSION = 3;
const _RECOVERY_COMMAND_QUEUE_COMPACT_LEGACY_VERSION = 2;
const _RECOVERY_COMMAND_QUEUE_LEGACY_VERSION = 1;
const _RECOVERY_COMMAND_QUEUE_LIMIT = 32;
const _RECOVERY_COMMAND_QUEUE_MAX_BYTES = 3_500_000;
const _RECOVERY_COMMAND_TRACK_PREFIX = "recoveryCommand";
const _SERVER_AUTHORITATIVE_CHARACTER_PATHS = ["/inventory", "/xp"];
const _DEFINITIVE_RECOVERY_FAILURE_CODES = new Set([
	"INVALID_REQUEST",
	"INVALID_ID",
	"IDEMPOTENCY_KEY_REQUIRED",
	"IDEMPOTENCY_KEY_REUSED",
	"IDEMPOTENCY_RESULT_GONE",
	"PAYLOAD_TOO_LARGE",
	"REQUEST_REJECTED",
	"CHARACTER_NOT_FOUND",
	"CHARACTER_INVALID",
	"CHARACTER_TOO_LARGE",
	"CONTENT_POLICY_VIOLATION",
	"RULES_PROTOCOL_UNSUPPORTED",
	"RULES_SCHEMA_UNSUPPORTED",
	"RULES_CATALOG_UNSUPPORTED",
	"RULES_UNAVAILABLE",
	"CLOUD_DATA_INVALID",
	"CLOUD_DATA_TOO_LARGE",
	"CLOUD_DATA_TOO_DEEP",
	"CLOUD_HTML_FORBIDDEN",
	"CLOUD_URL_FORBIDDEN",
	"CLOUD_KEY_FORBIDDEN",
]);

// Matches the server's character lease TTL; a lease older than this may already belong to another device.
const _LOCAL_WRITER_LEASE_WINDOW_MS = 30_000;

const isServerAuthoritativeCharacterPath = path => _SERVER_AUTHORITATIVE_CHARACTER_PATHS
	.some(authoritativePath => path === authoritativePath || path.startsWith(`${authoritativePath}/`));

export class HubHttpCharacterRepository {
	isRescueMirrorEnabled = false;

	constructor ({
		campaignId = null,
		api = new HubApiClient(),
		broadcastSync = null,
		fnGetRulesVersionId = () => null,
		fnNormalizeCharacterDocument = getCharacterDocumentWithoutDeterministicItemAliases,
		fnNow = () => Date.now(),
		activityReplayWindowMs = HUB_COMMAND_REPLAY_WINDOW_MS,
	}) {
		if (campaignId != null && (typeof campaignId !== "string" || !campaignId)) throw new TypeError(`campaignId must be a non-empty string or null.`);
		if (typeof fnNormalizeCharacterDocument !== "function") throw new TypeError(`fnNormalizeCharacterDocument must be a function.`);
		if (typeof fnNow !== "function") throw new TypeError(`fnNow must be a function.`);
		if (!Number.isFinite(activityReplayWindowMs) || activityReplayWindowMs <= 0) throw new TypeError(`activityReplayWindowMs must be positive.`);
		this._campaignId = campaignId;
		this._api = api;
		this._fnGetRulesVersionId = fnGetRulesVersionId;
		this._fnNormalizeCharacterDocument = fnNormalizeCharacterDocument;
		this._fnNow = fnNow;
		this._activityReplayWindowMs = activityReplayWindowMs;
		this._scopeKey = campaignId || "detached";
		this._broadcastSync = broadcastSync || (
			!campaignId || typeof BroadcastChannel === "undefined"
				? null
				: new HubBroadcastSync({campaignId})
		);
		this._session = null;
		this._pSession = null;
		this._accepted = new Map();
		this._access = new Map();
		this._roleScopedListGeneration = 0;
		this._canonicalIds = new Map();
		this._recoveryOnlyIds = new Set();
		this._leases = new Map();
		this._leaseAcquiredAt = new WeakMap();
		this._conflicts = new Map();
		this._pMutationQueue = Promise.resolve();
		this._pendingWrites = 0;
		this._recoveryStorage = globalThis.sessionStorage || null;
		this._recoveryVersions = new Map();
		this._failedWrites = new Map();
		this._latestSubmitted = new Map();
		this._recoveredBases = new Map();
		this._recoveryCommandQueues = new Map();
		// Operation-aware reconciliation state (ADR 0012). Coverage is per track because a freshly fetched
		// canonical document and the recovery draft returned alongside it can sit at different revisions.
		this._coverage = new Map();
		this._appliedEventIds = new Map();
		this._appliedOperationLegIds = new Map();
		this._pendingResync = new Map();
		this._resyncInFlight = new Set();
		this._realtimeCursors = new Map();
		this._saveBlocks = new Map();
		this._operationConflicts = new Map();
		// Separate from `_conflicts` on purpose: a live conflict must receive the same operation transform, but
		// must NOT gate `pUpsert` the way a stored overlap conflict does.
		this._liveConflicts = new Map();
		this._revisionlessCoverage = new Map();
	}

	async _pEnsureSession () {
		if (!this._session) {
			this._pSession ||= Promise.resolve(this._api.pGetSession())
				.then(session => this._session = session)
				.finally(() => this._pSession = null);
			await this._pSession;
		}
		if (!this._session.signedIn) throw new Error(`Sign in to edit campaign characters.`);
	}

	_getData (character) {
		return {...structuredClone(character.data), id: character.id};
	}

	_getSnapshotData (character) {
		// Compare and persist the same JSON shape the API sends; undefined object fields
		// otherwise produce whole-array patches even though the wire format omits them.
		const out = JSON.parse(JSON.stringify(character));
		delete out.id;
		return out;
	}

	_getOperationWatermark (characterId, character = null) {
		const candidates = [
			character?.operationWatermark,
			this._realtimeCursors.get(characterId)?.operationWatermark,
		].filter(Number.isInteger);
		return candidates.length ? Math.max(...candidates) : null;
	}

	_assertCharacterScope (character) {
		const campaignId = character.campaignId || null;
		if (campaignId === this._campaignId) return;
		const error = new Error(`Character campaign changed.`);
		error.code = "CHARACTER_CAMPAIGN_MISMATCH";
		error.characterId = character.id;
		error.campaignId = campaignId;
		throw error;
	}

	_getListedCharacterAccess (character) {
		const accountId = this._session?.account?.id;
		if (accountId && character.ownerAccountId && character.ownerAccountId !== accountId) return CHARACTER_ACCESS_MODES.DM_READ_ONLY;
		return CHARACTER_ACCESS_MODES.OWNER;
	}

	getCharacterAccess ({characterId}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		return this._access.get(canonicalId) || null;
	}

	isCharacterReadOnly ({characterId}) {
		return this.getCharacterAccess({characterId}) === CHARACTER_ACCESS_MODES.DM_READ_ONLY;
	}

	isCharacterOwnerWriteContext ({characterId}) {
		return this.getCharacterAccess({characterId}) === CHARACTER_ACCESS_MODES.OWNER
			&& this.isCharacterReadOnly({characterId}) === false;
	}

	invalidateRoleScopedCharacterAccess () {
		this._roleScopedListGeneration++;
		const characterIds = new Set([...this._access]
			.filter(([, access]) => access === CHARACTER_ACCESS_MODES.DM_READ_ONLY)
			.map(([characterId]) => characterId));
		const accountId = this._session?.account?.id || null;
		if (accountId) {
			for (const [characterId, character] of this._accepted) {
				if (
					(character.campaignId || null) === this._campaignId
					&& character.ownerAccountId
					&& character.ownerAccountId !== accountId
				) characterIds.add(characterId);
			}
		}
		if (!characterIds.size) return [];
		const maps = [
			this._accepted,
			this._access,
			this._leases,
			this._coverage,
			this._appliedEventIds,
			this._appliedOperationLegIds,
			this._pendingResync,
			this._realtimeCursors,
			this._saveBlocks,
			this._operationConflicts,
			this._liveConflicts,
		];
		for (const characterId of characterIds) {
			for (const map of maps) map.delete(characterId);
			this._recoveryOnlyIds.delete(characterId);
			this._resyncInFlight.delete(characterId);
			for (const [aliasId, canonicalId] of [...this._canonicalIds]) {
				if (aliasId === characterId || canonicalId === characterId) this._canonicalIds.delete(aliasId);
			}
		}
		return [...characterIds];
	}

	_assertCharacterEditable ({characterId}) {
		if (!this.isCharacterReadOnly({characterId})) return;
		const error = new Error(`This character is open as a read-only DM view.`);
		error.code = "CHARACTER_READ_ONLY";
		error.characterId = characterId;
		throw error;
	}

	async pGetCampaignId ({characterId}) {
		await this._pEnsureSession();
		const recoveryRecord = this._getRecoveryStorageRecord(characterId, {isRequireOwner: true});
		const isMissingServerPatchRecovery = this._isMissingServerPatchRecoveryRecord(recoveryRecord);
		if (recoveryRecord?.intent === "create" || isMissingServerPatchRecovery) {
			return this._pRunMutation(async () => {
				if (isMissingServerPatchRecovery) {
					const recoveryCharacterId = this._getRecoveryRecordCharacterId(recoveryRecord);
					if (recoveryCharacterId && recoveryCharacterId !== characterId) {
						this._canonicalIds.set(characterId, recoveryCharacterId);
					}
				}
				await this._pListCharactersAndRecover();
				const canonicalId = this._canonicalIds.get(characterId) || characterId;
				const accepted = this._accepted.get(canonicalId);
				if (accepted) return accepted.campaignId || null;
				if (this._recoveryOnlyIds.has(canonicalId)) return this._campaignId;
				const character = await this._api.pGetCharacter({characterId: canonicalId});
				return character.campaignId || null;
			});
		}
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const character = await this._api.pGetCharacter({characterId: canonicalId});
		return character.campaignId || null;
	}

	async pList ({fnIsCurrent = null} = {}) {
		if (fnIsCurrent != null && typeof fnIsCurrent !== "function") throw new TypeError(`fnIsCurrent must be a function or null.`);
		const roleScopedListGeneration = this._roleScopedListGeneration;
		await this._pEnsureSession();
		const accountId = this._session?.account?.id || null;
		return this._pRunMutation(() => this._pListCharactersAndRecover({
			accountId,
			fnIsCurrent,
			roleScopedListGeneration,
		}));
	}

	async _pListCharactersAndRecover ({
		accountId = this._session?.account?.id || null,
		fnIsCurrent = null,
		roleScopedListGeneration = this._roleScopedListGeneration,
	} = {}) {
		const isCurrent = () => (
			roleScopedListGeneration === this._roleScopedListGeneration
			&& accountId === (this._session?.account?.id || null)
			&& (!fnIsCurrent || fnIsCurrent())
		);
		if (!isCurrent()) return null;
		const characters = (await this._api.pListCharacters({campaignId: this._campaignId}))
			.filter(character => this._campaignId || character.campaignId == null);
		if (!isCurrent()) return null;
		const out = [];
		const listedIds = new Set();
		this._recoveryOnlyIds.clear();
		for (const character of characters) {
			const accepted = this._accepted.get(character.id);
			const isAcceptedNewer = accepted
				&& Number.isFinite(Number(accepted.revision))
				&& Number.isFinite(Number(character.revision))
				&& Number(accepted.revision) > Number(character.revision);
			const current = isAcceptedNewer ? accepted : character;
			if (!isAcceptedNewer) this._accepted.set(character.id, character);
			this._access.set(character.id, this._getListedCharacterAccess(character));
			listedIds.add(character.id);
			let recovery = null;
			const isOwner = !!accountId && character.ownerAccountId === accountId;
			if (isOwner) {
				this._bindUnboundLegacyRecoveryOwner({
					characterId: character.id,
					expectedIntent: "patch",
				});
			}
			if (isOwner && character.clientImportId && character.clientImportId !== character.id) {
				const recoveryRecord = this._getRecoveryStorageRecord(character.clientImportId, {isRequireOwner: true});
				const isMatchingCreateRecovery = recoveryRecord?.intent === "create"
					&& recoveryRecord.parsed?.clientImportId === character.clientImportId
					&& !this._isMissingServerPatchRecoveryRecord(recoveryRecord);
				if (isMatchingCreateRecovery) {
					recovery = this.getPendingRecovery(character.clientImportId);
					if (recovery) this._migrateCharacterIdentity({fromId: character.clientImportId, toId: character.id});
				}
			}
			recovery ||= isOwner ? this.getPendingRecovery(character.id) : null;
			out.push(recovery ? {...structuredClone(recovery), id: character.id} : this._getData(current));
		}

		for (const characterId of this._getOwnedRecoveryOnlyCharacterIds()) {
			if (listedIds.has(characterId) || this._canonicalIds.has(characterId)) continue;
			const recovery = this.getPendingRecovery(characterId);
			if (!recovery) continue;
			this._recoveryOnlyIds.add(characterId);
			this._access.set(characterId, CHARACTER_ACCESS_MODES.OWNER);
			listedIds.add(characterId);
			out.push({...structuredClone(recovery), id: characterId});
		}
		return out;
	}

	async pGet ({characterId}) {
		const roleScopedListGeneration = this._roleScopedListGeneration;
		await this._pEnsureSession();
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (this._recoveryOnlyIds.has(canonicalId)) {
			const recovery = this._failedWrites.get(canonicalId) || this.getPendingRecovery(canonicalId);
			if (recovery) {
				this._access.set(canonicalId, CHARACTER_ACCESS_MODES.OWNER);
				const book = this._getCoverageBook(canonicalId);
				book.live = this._cloneTrackCoverage(book.failedWrite);
				return {...structuredClone(recovery), id: canonicalId};
			}
			this._recoveryOnlyIds.delete(canonicalId);
		}
		const projection = typeof this._api.pGetCharacterProjection === "function"
			? await this._api.pGetCharacterProjection({characterId: canonicalId})
			: null;
		const character = projection
			? getCanonicalCharacterWithOperationWatermark(projection)
			: await this._api.pGetCharacter({characterId: canonicalId});
		this._assertCharacterScope(character);
		const access = getCanonicalProjectionAccess(projection) || this._getListedCharacterAccess(character);
		if (
			roleScopedListGeneration !== this._roleScopedListGeneration
			&& (
				access !== CHARACTER_ACCESS_MODES.OWNER
				|| !this._session?.account?.id
				|| character.ownerAccountId !== this._session.account.id
			)
		) return null;
		this._accepted.set(canonicalId, character);
		this._access.set(canonicalId, access);
		if (access === CHARACTER_ACCESS_MODES.OWNER) {
			this._bindUnboundLegacyRecoveryOwner({
				characterId: canonicalId,
				expectedIntent: "patch",
			});
		}
		const book = this._getCoverageBook(canonicalId);
		book.acceptedOperationLegIds = new BoundedIdSet();
		const recovery = access === CHARACTER_ACCESS_MODES.OWNER
			? this._failedWrites.get(canonicalId) || this.getPendingRecovery(canonicalId)
			: null;
		if (recovery) {
			const latestCommand = this._getRecoveryCommandQueueEntry(canonicalId)?.queue?.at(-1);
			const recoveredSnapshot = latestCommand?.submittedSnapshot || recovery;
			this._failedWrites.set(canonicalId, {...structuredClone(recoveredSnapshot), id: canonicalId});
			if (latestCommand) {
				book.failedWrite = this._cloneTrackCoverage(latestCommand.submittedSnapshotCoverage);
				this._latestSubmitted.set(canonicalId, structuredClone(recoveredSnapshot));
				book.latestSubmitted = this._cloneTrackCoverage(latestCommand.submittedSnapshotCoverage);
			}
			this._clearObsoleteCharacterAliasState(canonicalId);
			// The document handed back is an older draft, not the canonical truth just stored above, so the live
			// track keeps its own (possibly unknown) coverage instead of inheriting the fetched revision.
			book.live = this._cloneTrackCoverage(book.failedWrite);
			return {...structuredClone(recoveredSnapshot), id: canonicalId};
		}
		this._clearObsoleteCharacterAliasState(canonicalId);
		// Teardown forgets track coverage, but a settled submit cache is not a recoverable draft.
		if (access === CHARACTER_ACCESS_MODES.OWNER && !Number.isInteger(book.latestSubmitted.revision)
			&& !this._getRecoveryCommandQueueEntry(canonicalId)?.queue?.length) {
			this._latestSubmitted.delete(canonicalId);
		}
		book.live = createCoverage({
			revision: character.revision,
			acceptedSequence: this._getOperationWatermark(canonicalId, character),
		});
		return this._getData(character);
	}

	_cloneTrackCoverage (coverage) {
		return createCoverage({
			revision: coverage?.revision ?? null,
			acceptedSequence: coverage?.acceptedSequence ?? null,
			appliedOperationLegIds: coverage?.appliedOperationLegIds,
			...(!coverage?.appliedOperationLegIds ? {appliedOperationIds: coverage?.appliedOperationIds} : {}),
		});
	}

	async pAcquireLease ({characterId, isTakeover = false}) {
		await this._pEnsureSession();
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		this._assertCharacterEditable({characterId: canonicalId});
		const lease = await this._api.pAcquireCharacterLease({characterId: canonicalId, isTakeover});
		this._leases.set(canonicalId, lease);
		if (lease && typeof lease === "object") this._leaseAcquiredAt.set(lease, this._fnNow());
		this._broadcastSync?.announceLease({resourceId: canonicalId, epoch: lease.epoch});
		return lease;
	}

	/**
	 * Whether this page is the character's current writer: it holds the one-editor lease, acquired locally
	 * within the server lease lifetime, and no same-browser tab has since claimed it. A same-account device or tab
	 * without the lease is a reader and must converge on the writer's changes. Measured on the local clock only.
	 */
	isLocalCharacterWriter ({characterId}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (this.isCharacterReadOnly({characterId: canonicalId})) return false;
		const lease = this._leases.get(canonicalId);
		const acquiredAt = lease && typeof lease === "object" ? this._leaseAcquiredAt.get(lease) : undefined;
		if (acquiredAt == null || this._fnNow() - acquiredAt > _LOCAL_WRITER_LEASE_WINDOW_MS) return false;
		const remoteEditor = this._broadcastSync?.getRemoteEditor?.(canonicalId);
		return !(remoteEditor && Number(remoteEditor.epoch) >= Number(lease.epoch));
	}

	_pRunMutation (fnMutate) {
		const pResult = this._pMutationQueue.then(fnMutate, fnMutate);
		this._pMutationQueue = pResult.catch(() => {});
		return pResult;
	}

	pEnqueueRealtimeDelivery ({characterId, fnDeliver}) {
		if (typeof characterId !== "string" || !characterId) throw new TypeError(`characterId is required.`);
		if (typeof fnDeliver !== "function") throw new TypeError(`fnDeliver is required.`);
		return this._pRunMutation(fnDeliver);
	}

	/**
	 * Rebase an authoritative document mutation (for example, inventory escrow) into every
	 * local track. Unlike a projection invalidation, this updates accepted truth and live state
	 * together; unlike a reload, it preserves disjoint edits made while the sheet was open.
	 */
	async pReconcileAuthoritativeCharacter ({
		characterId,
		fnGetLiveData = null,
		fnAdoptLive = null,
		fnIsCurrent = () => true,
		isPreserveLocalOnConflict = false,
	} = {}) {
		if (typeof characterId !== "string" || !characterId) throw new TypeError(`characterId is required.`);
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		return this._pRunMutation(async () => {
			if (!fnIsCurrent()) return {status: "fenced"};
			await this._pEnsureSession();
			if (!fnIsCurrent()) return {status: "fenced"};
			const canonical = await this._api.pGetCharacter({characterId: canonicalId});
			this._assertCharacterScope(canonical);
			if (!fnIsCurrent()) return {status: "fenced"};

			const accepted = this._accepted.get(canonicalId);
			if (!accepted) return {status: "unavailable"};
			if (canonical.revision < accepted.revision) return {status: "stale"};
			const conflictsBefore = [this._conflicts, this._liveConflicts].map(store => structuredClone(store.get(canonicalId)));
			const abortFenced = () => {
				[this._conflicts, this._liveConflicts].forEach((store, index) => {
					if (conflictsBefore[index]) store.set(canonicalId, conflictsBefore[index]);
					else store.delete(canonicalId);
				});
				return {status: "fenced"};
			};

			this._rebaseConflictForAuthoritative({
				store: this._conflicts,
				canonicalId,
				accepted,
				canonical,
				isPreserveLocalOnConflict,
				isClearOnResolve: true,
			});
			this._rebaseConflictForAuthoritative({
				store: this._liveConflicts,
				canonicalId,
				accepted,
				canonical,
				isPreserveLocalOnConflict,
				isClearOnResolve: false,
			});
			const liveData = fnGetLiveData?.();
			const existingConflict = this._conflicts.get(canonicalId);
			if (existingConflict) {
				return {status: "conflict", conflicts: structuredClone(existingConflict.conflicts)};
			}
			if (canonical.revision === accepted.revision && !diffJson(accepted.data, canonical.data).length) {
				const recoveryQueueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
				if (recoveryQueueEntry?.queue.length) {
					const latest = recoveryQueueEntry.queue.at(-1);
					const isActivityPending = recoveryQueueEntry.queue.some(command => command.submittedActivity);
					if (
						!isActivityPending
						&& this._areCharacterCandidatesSemanticallyEqual(latest.submittedSnapshot, canonical.data)
					) this._clearFailedRecovery(canonicalId);
				} else if (
					this._failedWrites.has(canonicalId)
					&& this._areCharacterCandidatesSemanticallyEqual(this._failedWrites.get(canonicalId), canonical.data)
				) this._clearFailedRecovery(canonicalId);
				return {status: "unchanged"};
			}

			const book = this._getCoverageBook(canonicalId);
			const staged = {};
			const conflicts = [];
			const authoritativeDiscarded = {};
			const stageRebase = (name, local) => {
				if (local === undefined) return;
				const rebased = this._rebaseAuthoritativeCandidate({
					base: accepted.data,
					local,
					remote: canonical.data,
					isPreserveLocalOnConflict,
				});
				if (rebased.isConflict) conflicts.push(...rebased.conflicts.map(conflict => ({track: name, ...conflict})));
				if (rebased.isConflict) authoritativeDiscarded[name] = structuredClone(local);
				staged[name] = rebased.document;
			};
			stageRebase("live", liveData);
			if (this._latestSubmitted.has(canonicalId)) stageRebase("latestSubmitted", this._latestSubmitted.get(canonicalId));
			const recoveryQueueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
			if (recoveryQueueEntry?.queue.length) {
				for (const [index, command] of recoveryQueueEntry.queue.entries()) {
					stageRebase(this._getRecoveryCommandTrackName({index, part: "base"}), command.submittedBase);
					stageRebase(this._getRecoveryCommandTrackName({index, part: "snapshot"}), command.submittedSnapshot);
				}
			} else if (this._failedWrites.has(canonicalId)) {
				stageRebase("failedWrite", this._failedWrites.get(canonicalId));
			}

			const recoveryQueueNxt = this._getRecoveryQueueFromAuthoritativeRebase({canonicalId, canonical, staged});
			if (!fnIsCurrent()) return abortFenced();
			let stagedRecoveryQueue = null;
			if (recoveryQueueNxt) {
				try {
					stagedRecoveryQueue = this._stageRecoveryCommandQueue({
						characterId: canonicalId,
						queue: recoveryQueueNxt,
					});
				} catch (error) {
					if (!fnIsCurrent()) return abortFenced();
					this._setSaveBlock(canonicalId, {
						reason: "recovery_storage_failed",
						code: error.code || "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
						message: error.message || `Cloud character recovery storage failed.`,
					});
					return {status: "failed", error: {code: error.code, message: error.message}};
				}
			}
			if (!fnIsCurrent()) {
				this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
				return abortFenced();
			}

			if (conflicts.length) {
				const latestRecoverySnapshotName = recoveryQueueEntry?.queue.length
					? this._getRecoveryCommandTrackName({index: recoveryQueueEntry.queue.length - 1, part: "snapshot"})
					: null;
				const local = staged.live
					|| liveData
					|| this._latestSubmitted.get(canonicalId)
					|| (latestRecoverySnapshotName ? staged[latestRecoverySnapshotName] : null)
					|| this._failedWrites.get(canonicalId)
					|| accepted.data;
				const recovery = {
					base: structuredClone(accepted.data),
					local: structuredClone(local),
					server: structuredClone(canonical.data),
					serverDocument: structuredClone(canonical),
					conflicts,
					coverage: {
						base: serializeCoverage(this._getAcceptedCoverage(canonicalId)),
						local: serializeCoverage(book.live),
						server: serializeCoverage(createCoverage({revision: canonical.revision, acceptedSequence: this._getOperationWatermark(canonicalId, canonical)})),
					},
					authoritativeDiscarded,
				};
				if (stagedRecoveryQueue) this._commitStagedRecoveryCommandQueue(stagedRecoveryQueue);
				this._conflicts.set(canonicalId, recovery);
				return {status: "conflict", conflicts: structuredClone(conflicts)};
			}

			if (Object.hasOwn(staged, "live") && typeof fnAdoptLive === "function") {
				try {
					fnAdoptLive(structuredClone(staged.live));
				} catch (error) {
					this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
					if (!fnIsCurrent()) return abortFenced();
					return {status: "failed", error: {code: "LIVE_ADOPTION_FAILED", message: error?.message}};
				}
			}

			if (stagedRecoveryQueue) this._commitStagedRecoveryCommandQueue(stagedRecoveryQueue);
			this._accepted.set(canonicalId, canonical);
			const acceptedSequence = this._getOperationWatermark(canonicalId, canonical);
			book.live = createCoverage({
				revision: canonical.revision,
				acceptedSequence,
				appliedOperationLegIds: book.live.appliedOperationLegIds,
			});
			if (Object.hasOwn(staged, "latestSubmitted")) {
				this._latestSubmitted.set(canonicalId, staged.latestSubmitted);
				book.latestSubmitted = createCoverage({
					revision: canonical.revision,
					acceptedSequence,
					appliedOperationLegIds: book.latestSubmitted.appliedOperationLegIds,
				});
			}

			if (Object.hasOwn(staged, "failedWrite")) {
				if (this._areCharacterCandidatesSemanticallyEqual(staged.failedWrite, canonical.data)) {
					this._clearFailedRecovery(canonicalId);
				} else {
					this._failedWrites.set(canonicalId, {...staged.failedWrite, id: canonicalId});
					this._recoveredBases.set(canonicalId, structuredClone(canonical.data));
					book.failedWrite = createCoverage({
						revision: canonical.revision,
						acceptedSequence,
						appliedOperationLegIds: book.failedWrite.appliedOperationLegIds,
					});
					book.recoveredBase = this._cloneTrackCoverage(book.failedWrite);
				}
			}
			if (!stagedRecoveryQueue) this._writeRecoveryCoverage(canonicalId);
			this._clearRecoveryStorageSaveBlock(canonicalId);
			return {
				status: "reconciled",
				revision: canonical.revision,
				liveNext: Object.hasOwn(staged, "live") ? structuredClone(staged.live) : undefined,
			};
		});
	}

	_rebaseAuthoritativeCandidate ({base, local, remote, isPreserveLocalOnConflict = false}) {
		// Carry is a one-way Character Sheet projection, not editable character state. Server-side
		// inventory mutations deliberately remove it, while the live sheet may independently
		// recompute it as data finishes loading; those concurrent derived changes must not block
		// adoption of the authoritative inventory that the next serialization will summarize.
		const rawLocal = this._getSnapshotData(local);
		const rawRemote = this._getSnapshotData(remote);
		const normalizedBase = this._getNormalizedCharacterCandidate(base);
		const normalizedLocal = this._getNormalizedCharacterCandidate(rawLocal);
		const normalizedRemote = this._getNormalizedCharacterCandidate(rawRemote);
		if (!diffJson(normalizedLocal, normalizedRemote).length) {
			const patches = getJsonPatchesWithDocumentValues({
				patches: diffJson(normalizedBase, normalizedLocal),
				document: rawLocal,
			});
			return {
				isConflict: false,
				conflicts: [],
				patches,
				document: rawRemote,
			};
		}
		const rebased = rebaseJsonChanges({
			base: normalizedBase,
			local: normalizedLocal,
			remote: normalizedRemote,
		});
		if (!rebased.isConflict) {
			const patches = getJsonPatchesWithDocumentValues({patches: rebased.patches, document: rawLocal});
			return {
				...rebased,
				patches,
				document: applyJsonPatch(rawRemote, patches),
			};
		}
		const conflictingPaths = new Set(rebased.conflicts.map(conflict => conflict.localPath));
		// A recovery choice may reapply disjoint local edits, but must never overwrite
		// authoritative escrow changes at an overlapping path.
		const patches = getJsonPatchesWithDocumentValues({
			patches: isPreserveLocalOnConflict
				? rebased.patches.filter(patch => !(
					conflictingPaths.has(patch.path)
					&& isServerAuthoritativeCharacterPath(patch.path)
				))
				: rebased.patches.filter(patch => !conflictingPaths.has(patch.path)),
			document: rawLocal,
		});
		return {
			...rebased,
			patches,
			document: applyJsonPatch(rawRemote, patches),
		};
	}

	_getNormalizedCharacterCandidate (candidate) {
		const out = this._fnNormalizeCharacterDocument(this._getSnapshotData(candidate));
		if (!out || typeof out !== "object" || Array.isArray(out)) return out;
		delete out.carry;
		delete out._savedAt;
		return out;
	}

	_areCharacterCandidatesSemanticallyEqual (left, right) {
		return !diffJson(
			this._getNormalizedCharacterCandidate(left),
			this._getNormalizedCharacterCandidate(right),
		).length;
	}

	_rebaseOwnerCandidate ({base, local, remote}) {
		const rawBase = this._getSnapshotData(base);
		const rawLocal = this._getSnapshotData(local);
		const rawRemote = this._getSnapshotData(remote);
		const withoutClientMetadata = candidate => {
			const out = this._fnNormalizeCharacterDocument(candidate);
			if (!out || typeof out !== "object" || Array.isArray(out)) return out;
			delete out._savedAt;
			return out;
		};
		const normalizedBase = withoutClientMetadata(rawBase);
		const normalizedLocal = withoutClientMetadata(rawLocal);
		const normalizedRemote = withoutClientMetadata(rawRemote);
		const rebased = rebaseJsonChanges({
			base: normalizedBase,
			local: normalizedLocal,
			remote: normalizedRemote,
		});
		const patches = getJsonPatchesWithDocumentValues({patches: rebased.patches, document: rawLocal});
		return {
			...rebased,
			patches,
			document: rebased.isConflict ? null : applyJsonPatch(rawRemote, patches),
		};
	}

	_getConflictRebaseState (conflict) {
		const rebased = this._rebaseOwnerCandidate({
			base: conflict.base,
			local: conflict.local,
			remote: conflict.server,
		});
		const survivingCandidates = [conflict.base, conflict.local, conflict.server]
			.map(candidate => this._getNormalizedCharacterCandidate(candidate));
		const isDiscardedIntentPreserved = Object.values(conflict.authoritativeDiscarded || {})
			.every(discarded => {
				const normalized = this._getNormalizedCharacterCandidate(discarded);
				return survivingCandidates.some(candidate => !diffJson(candidate, normalized).length);
			});
		return {rebased, isDiscardedIntentPreserved};
	}

	_rebaseConflictForAuthoritative ({
		store,
		canonicalId,
		accepted,
		canonical,
		isPreserveLocalOnConflict = false,
		isClearOnResolve,
	}) {
		const conflict = store.get(canonicalId);
		if (!conflict) return;
		const next = {
			...conflict,
			server: structuredClone(canonical.data),
			serverDocument: structuredClone(canonical),
			coverage: {...(conflict.coverage || {})},
			authoritativeDiscarded: {...(conflict.authoritativeDiscarded || {})},
		};
		for (const key of ["base", "local"]) {
			const rebased = this._rebaseAuthoritativeCandidate({
				base: accepted.data,
				local: conflict[key],
				remote: canonical.data,
				isPreserveLocalOnConflict: isPreserveLocalOnConflict && key === "local",
			});
			next[key] = rebased.document;
			if (rebased.isConflict) next.authoritativeDiscarded[key] = structuredClone(conflict[key]);
			const coverage = this._getConflictCoverage(conflict, key);
			coverage.revision = canonical.revision;
			next.coverage[key] = serializeCoverage(coverage);
		}
		const serverCoverage = this._getConflictCoverage(conflict, "server");
		serverCoverage.revision = canonical.revision;
		next.coverage.server = serializeCoverage(serverCoverage);
		const {rebased, isDiscardedIntentPreserved} = this._getConflictRebaseState(next);
		if (!rebased.isConflict && isClearOnResolve && isDiscardedIntentPreserved) {
			store.delete(canonicalId);
			return;
		}
		next.conflicts = rebased.conflicts;
		next.isResolved = !rebased.isConflict;
		store.set(canonicalId, next);
	}

	// #region Operation-aware reconciliation (ADR 0012)

	_getCoverageBook (characterId) {
		let book = this._coverage.get(characterId);
		if (!book) {
			book = {
				live: createCoverage(),
				latestSubmitted: createCoverage(),
				recoveredBase: createCoverage(),
				failedWrite: createCoverage(),
				acceptedOperationLegIds: new BoundedIdSet(),
			};
			this._coverage.set(characterId, book);
		}
		return book;
	}

	_getAppliedIds (characterId) {
		let events = this._appliedEventIds.get(characterId);
		if (!events) this._appliedEventIds.set(characterId, events = new BoundedIdSet());
		let operationLegs = this._appliedOperationLegIds.get(characterId);
		if (!operationLegs) this._appliedOperationLegIds.set(characterId, operationLegs = new BoundedIdSet());
		return {events, operationLegs};
	}

	_getAcceptedCoverage (characterId) {
		const accepted = this._accepted.get(characterId);
		if (!accepted) return createCoverage();
		return createCoverage({
			revision: Number.isInteger(accepted.revision) ? accepted.revision : null,
			acceptedSequence: this._getOperationWatermark(characterId, accepted),
			appliedOperationLegIds: this._getCoverageBook(characterId).acceptedOperationLegIds,
		});
	}

	/** The document revision this repository last accepted from the server, or null when unknown. */
	getAcceptedRevision ({characterId} = {}) {
		if (typeof characterId !== "string" || !characterId) return null;
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const revision = this._accepted.get(canonicalId)?.revision;
		return Number.isInteger(revision) ? revision : null;
	}

	/**
	 * Record the authoritative cursor for a character. `operationWatermark` is the campaign sequence of the
	 * latest applied operation already reflected in canonical truth, and is the `afterSequence` used when
	 * ordered history has to be replayed to close a coverage gap.
	 */
	recordRealtimeCursor ({characterId, lastSequence = null, revision = null, projectionRevision = null, operationWatermark = null}) {
		if (typeof characterId !== "string" || !characterId) return false;
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const previous = this._realtimeCursors.get(canonicalId) || {};
		const maxKnown = (left, right) => {
			const values = [left, right].filter(Number.isInteger);
			return values.length ? Math.max(...values) : null;
		};
		this._realtimeCursors.set(canonicalId, {
			lastSequence: maxKnown(previous.lastSequence, lastSequence),
			revision: maxKnown(previous.revision, revision),
			projectionRevision: maxKnown(previous.projectionRevision, projectionRevision),
			operationWatermark: maxKnown(previous.operationWatermark, operationWatermark),
		});
		return true;
	}

	isSaveBlocked (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		return this._saveBlocks.has(canonicalId);
	}

	getSaveBlock (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const block = this._saveBlocks.get(canonicalId);
		return block ? structuredClone(block) : null;
	}

	_setSaveBlock (characterId, block) {
		this._saveBlocks.set(characterId, block);
	}

	_clearSaveBlock (characterId) {
		this._saveBlocks.delete(characterId);
	}

	_clearRecoveryStorageSaveBlock (characterId) {
		if (this._saveBlocks.get(characterId)?.reason === "recovery_storage_failed") this._clearSaveBlock(characterId);
	}

	_recordOperationConflict ({canonicalId, plan, eventId, sequence, liveData, resultingCharacterRevision}) {
		const accepted = this._accepted.get(canonicalId);
		const serverData = plan.prepared?.accepted
			|| (plan.decisions?.accepted === TRACK_DECISION.COVERED ? accepted?.data : null);
		const isSourceConflict = plan.blockedTransform === CHARACTER_OPERATION_LEGS.SOURCE;
		const recovery = {
			kind: isSourceConflict ? "source_resource_conflict" : "operation_live_conflict",
			operationId: plan.operationId,
			operationLegKey: plan.operationLegKey,
			leg: plan.leg,
			eventId,
			sequence,
			resultingCharacterRevision,
			base: accepted ? structuredClone(accepted.data) : null,
			local: liveData === undefined ? null : structuredClone(liveData),
			server: serverData == null ? null : structuredClone(serverData),
			serverDocument: accepted && serverData != null
				? {...structuredClone(accepted), data: structuredClone(serverData), revision: resultingCharacterRevision}
				: null,
			envelope: {
				eventId,
				sequence,
				leg: plan.leg,
				operationId: plan.operationId,
				operation: plan.operation ? structuredClone(plan.operation) : null,
				sourceCost: plan.sourceCost ? structuredClone(plan.sourceCost) : null,
				resultingCharacterRevision,
			},
			error: structuredClone(plan.error),
		};
		this._operationConflicts.set(canonicalId, recovery);
		this._setSaveBlock(canonicalId, {
			reason: recovery.kind,
			code: isSourceConflict ? "SOURCE_COST_LOCAL_CONFLICT" : "OPERATION_LIVE_CONFLICT",
			message: isSourceConflict
				? `The source cost was consumed remotely, but the local draft already spent that resource. Reload canonical truth or export the local draft before resolving it.`
				: `The operation was applied remotely, but it cannot be applied safely to the local draft. Reload canonical truth or export the local draft before resolving it.`,
		});
	}

	getOperationConflictRecovery (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const recovery = this._operationConflicts.get(canonicalId);
		return recovery ? structuredClone(recovery) : null;
	}

	/**
	 * Forget every reconciliation-scoped structure for a character. Called on teardown paths (switch, detach,
	 * archive, access loss) so pending envelopes and coverage cannot outlive the subscription that produced them.
	 */
	clearRealtimeReconciliation ({characterId, exceptCharacterId = null} = {}) {
		if (characterId == null) {
			this._coverage.clear();
			this._appliedEventIds.clear();
			this._appliedOperationLegIds.clear();
			this._pendingResync.clear();
			this._resyncInFlight.clear();
			this._realtimeCursors.clear();
			this._saveBlocks.clear();
			this._liveConflicts.clear();
			this._operationConflicts.clear();
			return true;
		}
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (exceptCharacterId && canonicalId === (this._canonicalIds.get(exceptCharacterId) || exceptCharacterId)) return false;
		for (const map of [this._coverage, this._appliedEventIds, this._appliedOperationLegIds, this._pendingResync, this._realtimeCursors, this._saveBlocks, this._liveConflicts, this._operationConflicts]) {
			map.delete(canonicalId);
		}
		this._resyncInFlight.delete(canonicalId);
		return true;
	}

	_getConflictCoverage (recovery, key) {
		const coverage = recovery?.coverage?.[key];
		return coverage ? deserializeCoverage(serializeCoverage(coverage)) : createCoverage();
	}

	_addRecoveryQueueTracks ({canonicalId, tracks}) {
		const entry = this._getRecoveryCommandQueueEntry(canonicalId);
		for (const [index, command] of (entry?.queue || []).entries()) {
			tracks[this._getRecoveryCommandTrackName({index, part: "base"})] = {
				data: command.submittedBase,
				coverage: command.submittedBaseCoverage,
			};
			tracks[this._getRecoveryCommandTrackName({index, part: "snapshot"})] = {
				data: command.submittedSnapshot,
				coverage: command.submittedSnapshotCoverage,
			};
		}
		return entry;
	}

	_getRecoveryQueueFromPlan ({canonicalId, plan, sequence}) {
		const entry = this._getRecoveryCommandQueueEntry(canonicalId);
		if (!entry?.queue.length) return null;
		const revision = plan.revisionNext;
		const operationLegKey = plan.operationLegKey;
		const getTrack = ({command, index, part}) => {
			const name = this._getRecoveryCommandTrackName({index, part});
			const hasStaged = Object.hasOwn(plan.staged, name);
			const data = hasStaged ? plan.staged[name] : command[part === "base" ? "submittedBase" : "submittedSnapshot"];
			const coverageKey = part === "base" ? "submittedBaseCoverage" : "submittedSnapshotCoverage";
			const coverage = this._cloneTrackCoverage(command[coverageKey]);
			if (hasStaged) {
				coverage.revision = Math.max(Number.isInteger(coverage.revision) ? coverage.revision : 0, revision);
				markCoverageOperationLeg(coverage, operationLegKey);
				if (Number.isInteger(sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, sequence);
			} else if (plan.decisions[name] === TRACK_DECISION.COVERED) {
				markCoverageOperationLeg(coverage, operationLegKey);
				if (Number.isInteger(revision) && Number.isInteger(sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, sequence);
			}
			if (plan.status === RECONCILE_STATUS.COVERAGE_ONLY) markCoverageOperationLeg(coverage, operationLegKey);
			return {data: structuredClone(data), coverage};
		};
		return entry.queue.map((command, index) => {
			const base = getTrack({command, index, part: "base"});
			const snapshot = getTrack({command, index, part: "snapshot"});
			return {
				...command,
				submittedBase: base.data,
				submittedBaseCoverage: base.coverage,
				submittedSnapshot: snapshot.data,
				submittedSnapshotCoverage: snapshot.coverage,
			};
		});
	}

	_getRecoveryQueueFromWorkingSet ({canonicalId, working}) {
		const entry = this._getRecoveryCommandQueueEntry(canonicalId);
		if (!entry?.queue.length) return null;
		return entry.queue.map((command, index) => {
			const base = working[this._getRecoveryCommandTrackName({index, part: "base"})];
			const snapshot = working[this._getRecoveryCommandTrackName({index, part: "snapshot"})];
			return {
				...command,
				submittedBase: structuredClone(base.data),
				submittedBaseCoverage: this._cloneTrackCoverage(base.coverage),
				submittedSnapshot: structuredClone(snapshot.data),
				submittedSnapshotCoverage: this._cloneTrackCoverage(snapshot.coverage),
			};
		});
	}

	_getRecoveryQueueFromAuthoritativeRebase ({canonicalId, canonical, staged}) {
		const entry = this._getRecoveryCommandQueueEntry(canonicalId);
		if (!entry?.queue.length) return null;
		const acceptedSequence = this._getOperationWatermark(canonicalId, canonical);
		const getTrack = ({command, index, part}) => {
			const name = this._getRecoveryCommandTrackName({index, part});
			const coverageKey = part === "base" ? "submittedBaseCoverage" : "submittedSnapshotCoverage";
			return {
				data: structuredClone(Object.hasOwn(staged, name)
					? staged[name]
					: command[part === "base" ? "submittedBase" : "submittedSnapshot"]),
				coverage: createCoverage({
					revision: canonical.revision,
					acceptedSequence,
					appliedOperationLegIds: command[coverageKey].appliedOperationLegIds,
				}),
			};
		};
		return entry.queue.map((command, index) => {
			const base = getTrack({command, index, part: "base"});
			const snapshot = getTrack({command, index, part: "snapshot"});
			return {
				...command,
				submittedBase: base.data,
				submittedBaseCoverage: base.coverage,
				submittedSnapshot: snapshot.data,
				submittedSnapshotCoverage: snapshot.coverage,
			};
		});
	}

	_buildReconciliationTracks ({canonicalId, liveData}) {
		const book = this._getCoverageBook(canonicalId);
		const tracks = {};
		const accepted = this._accepted.get(canonicalId);
		if (accepted) tracks.accepted = {data: accepted.data, coverage: this._getAcceptedCoverage(canonicalId)};
		if (liveData !== undefined) tracks.live = {data: liveData, coverage: book.live};
		if (this._latestSubmitted.has(canonicalId)) tracks.latestSubmitted = {data: this._latestSubmitted.get(canonicalId), coverage: book.latestSubmitted};
		if (this._recoveredBases.has(canonicalId)) tracks.recoveredBase = {data: this._recoveredBases.get(canonicalId), coverage: book.recoveredBase};
		const recoveryQueueEntry = this._addRecoveryQueueTracks({canonicalId, tracks});
		if (!recoveryQueueEntry?.queue.length && this._failedWrites.has(canonicalId)) {
			tracks.failedWrite = {data: this._failedWrites.get(canonicalId), coverage: book.failedWrite};
		}
		const conflict = this._conflicts.get(canonicalId);
		if (conflict) {
			tracks.conflictBase = {data: conflict.base, coverage: this._getConflictCoverage(conflict, "base")};
			tracks.conflictLocal = {data: conflict.local, coverage: this._getConflictCoverage(conflict, "local")};
			tracks.conflictServer = {data: conflict.server, coverage: this._getConflictCoverage(conflict, "server")};
		}
		const liveConflict = this._liveConflicts.get(canonicalId);
		if (liveConflict) {
			tracks.liveConflictBase = {data: liveConflict.base, coverage: this._getConflictCoverage(liveConflict, "base")};
			tracks.liveConflictLocal = {data: liveConflict.local, coverage: this._getConflictCoverage(liveConflict, "local")};
			tracks.liveConflictServer = {data: liveConflict.server, coverage: this._getConflictCoverage(liveConflict, "server")};
		}
		const revisionlessIds = this._getRevisionlessCoverage(canonicalId).toArray({limit: 256});
		for (const track of Object.values(tracks)) {
			for (const key of revisionlessIds) markCoverageOperationLeg(track.coverage, key);
		}
		return tracks;
	}

	_getRevisionlessCoverageKey (characterId) {
		return `hub-character-operation-coverage:${this._scopeKey}:${this._session?.account?.id || "unbound"}:${characterId}`;
	}

	_getRevisionlessCoverage (characterId) {
		const key = this._getRevisionlessCoverageKey(characterId);
		if (this._revisionlessCoverage.has(key)) return this._revisionlessCoverage.get(key);
		let ids = [];
		const raw = this._recoveryStorage?.getItem(key);
		if (raw) {
			let parsed;
			try {
				parsed = JSON.parse(raw);
			} catch (cause) {
				throw Object.assign(new Error("Campaign no-op coverage is invalid. Reload or export before continuing.", {cause}), {code: "CHARACTER_RECOVERY_STORAGE_INVALID"});
			}
			if (parsed?.version !== 1 || !Array.isArray(parsed.operationLegIds) || parsed.operationLegIds.length > 256 || parsed.operationLegIds.some(id => typeof id !== "string")) {
				throw Object.assign(new Error("Campaign no-op coverage is invalid. Reload or export before continuing."), {code: "CHARACTER_RECOVERY_STORAGE_INVALID"});
			}
			ids = parsed.operationLegIds;
		}
		const coverage = new BoundedIdSet({ids});
		this._revisionlessCoverage.set(key, coverage);
		return coverage;
	}

	_stageRevisionlessCoverage ({characterId, operationLegKey = null, operationLegKeys = []}) {
		if (!this._recoveryStorage || !this._session?.account?.id) {
			throw Object.assign(new Error("Campaign no-op coverage could not be stored. Saving is paused."), {code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE"});
		}
		const key = this._getRevisionlessCoverageKey(characterId);
		const previousRaw = this._recoveryStorage.getItem(key);
		const ids = this._getRevisionlessCoverage(characterId).clone();
		for (const key of [operationLegKey, ...operationLegKeys]) {
			if (key) ids.add(key);
		}
		try {
			this._recoveryStorage.setItem(key, JSON.stringify({version: 1, operationLegIds: ids.toArray({limit: 256})}));
		} catch (cause) {
			throw Object.assign(new Error("Campaign no-op coverage could not be stored. Saving is paused.", {cause}), {code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE"});
		}
		return {key, ids, previousRaw};
	}

	_rollbackRevisionlessCoverage (staged) {
		if (!staged) return;
		if (staged.previousRaw == null) this._recoveryStorage.removeItem(staged.key);
		else this._recoveryStorage.setItem(staged.key, staged.previousRaw);
	}

	/**
	 * Apply one server-authoritative semantic operation across every document track, in three phases.
	 *
	 * PREPARE computes and validates everything without mutating. ADOPT LIVE hands the live document to the
	 * caller; if adoption throws, the caller restores its own state and this method mutates nothing. Only then
	 * does COMMIT publish the staged tracks, and applied ids are marked last so a failed transition never
	 * suppresses a later retry.
	 *
	 * Intended to be invoked synchronously from inside a realtime delivery so it is serialized against saves.
	 */
	applyRealtimeOperation ({
		characterId,
		leg = CHARACTER_OPERATION_LEGS.TARGET,
		operationId = null,
		operationLegKey = null,
		legId = null,
		changed = true,
		operation = null,
		sourceCost = null,
		resultingCharacterRevision,
		eventId = null,
		sequence = null,
		liveData,
		fnAdoptLive = null,
		fnIsCurrent = () => true,
	}) {
		if (typeof characterId !== "string" || !characterId) throw new TypeError(`characterId is required.`);
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const defer = () => {
			this._queuePendingResync({canonicalId,
				envelope: {
					eventId,
					sequence,
					leg,
					legId,
					changed,
					operationLegKey,
					operationId: operationId || operation?.operationId,
					operation,
					sourceCost,
					resultingCharacterRevision,
				}});
			return {status: "fenced"};
		};
		if (!fnIsCurrent()) return defer();
		const {events: appliedEventIds, operationLegs: appliedOperationLegIds} = this._getAppliedIds(canonicalId);
		let tracks;
		try {
			tracks = this._buildReconciliationTracks({canonicalId, liveData});
		} catch (error) {
			if (!fnIsCurrent()) return defer();
			const detail = {code: error.code || "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE", message: error.message || "Campaign effect coverage could not be read. Saving is paused."};
			this._setSaveBlock(canonicalId, {reason: "recovery_storage_failed", ...detail});
			return {status: RECONCILE_STATUS.BLOCKED, error: detail};
		}
		const plan = planOperationLeg({
			tracks,
			leg,
			operationId,
			operationLegKey,
			legId,
			changed,
			operation,
			sourceCost,
			resultingCharacterRevision,
			eventId,
			appliedEventIds,
			appliedOperationLegIds,
		});
		if (!fnIsCurrent()) return defer();

		if (plan.status === RECONCILE_STATUS.RESYNC_REQUIRED) {
			this._queuePendingResync({
				canonicalId,
				envelope: {
					eventId,
					sequence,
					leg,
					legId,
					changed,
					operationLegKey,
					operationId: plan.operationId || operationId || operation?.operationId,
					operation,
					sourceCost,
					resultingCharacterRevision,
				},
			});
			return {status: plan.status, decisions: plan.decisions};
		}
		if (plan.status === RECONCILE_STATUS.REJECTED || plan.status === RECONCILE_STATUS.BLOCKED) {
			const isCanonicalPrepared = plan.decisions?.accepted === TRACK_DECISION.COVERED
				|| Object.hasOwn(plan.prepared || {}, "accepted");
			if (plan.status === RECONCILE_STATUS.BLOCKED && isCanonicalPrepared && plan.blockedTrack !== "accepted") {
				this._recordOperationConflict({
					canonicalId,
					plan,
					eventId,
					sequence,
					liveData,
					resultingCharacterRevision,
				});
				return {status: plan.status, error: plan.error, decisions: plan.decisions, recovery: this.getOperationConflictRecovery(canonicalId)};
			}
			this._setSaveBlock(canonicalId, {
				reason: plan.status,
				code: plan.error?.code || "OPERATION_INVALID",
				message: plan.error?.message || `The effect could not be applied.`,
			});
			return {status: plan.status, error: plan.error, decisions: plan.decisions};
		}
		if (plan.status === RECONCILE_STATUS.SUPPRESSED) {
			this._commitAppliedIds({
				canonicalId,
				eventId,
				operationLegKey: plan.operationLegKey,
				sequence: Number.isInteger(resultingCharacterRevision) ? sequence : null,
			});
			return {status: plan.status, decisions: plan.decisions};
		}
		if (plan.status === RECONCILE_STATUS.COVERAGE_ONLY) {
			const queue = this._getRecoveryQueueFromPlan({canonicalId, plan, sequence: null});
			let durable = null;
			let revisionless = null;
			try {
				if (queue) durable = this._stageRecoveryCommandQueue({characterId: canonicalId, queue});
				revisionless = this._stageRevisionlessCoverage({characterId: canonicalId, operationLegKey: plan.operationLegKey});
			} catch (error) {
				this._rollbackStagedRecoveryCommandQueue(durable);
				if (!fnIsCurrent()) return defer();
				this._setSaveBlock(canonicalId, {reason: "recovery_storage_failed", code: error.code, message: error.message});
				return {status: RECONCILE_STATUS.BLOCKED, error: {code: error.code, message: error.message}};
			}
			if (!fnIsCurrent()) {
				this._rollbackStagedRecoveryCommandQueue(durable);
				this._rollbackRevisionlessCoverage(revisionless);
				return defer();
			}
			if (durable) this._commitStagedRecoveryCommandQueue(durable);
			this._revisionlessCoverage.set(revisionless.key, revisionless.ids);
			const book = this._getCoverageBook(canonicalId);
			book.acceptedOperationLegIds.add(plan.operationLegKey);
			for (const name of ["live", "latestSubmitted", "recoveredBase", "failedWrite"]) {
				if (plan.decisions[name]) markCoverageOperationLeg(book[name], plan.operationLegKey);
			}
			for (const store of [this._conflicts, this._liveConflicts]) {
				const conflict = store.get(canonicalId);
				if (!conflict) continue;
				conflict.coverage ||= {};
				for (const part of ["base", "local", "server"]) {
					const coverage = this._getConflictCoverage(conflict, part);
					markCoverageOperationLeg(coverage, plan.operationLegKey);
					conflict.coverage[part] = serializeCoverage(coverage);
				}
			}
			if (!durable) this._writeRecoveryCoverage(canonicalId);
			this._commitAppliedIds({canonicalId, eventId, operationLegKey: plan.operationLegKey});
			this._clearRecoveryStorageSaveBlock(canonicalId);
			return {status: RECONCILE_STATUS.COVERAGE_ONLY, liveChanged: false, decisions: plan.decisions};
		}

		const recoveryQueueNxt = this._getRecoveryQueueFromPlan({canonicalId, plan, sequence});
		let stagedRecoveryQueue = null;
		if (recoveryQueueNxt) {
			try {
				stagedRecoveryQueue = this._stageRecoveryCommandQueue({
					characterId: canonicalId,
					queue: recoveryQueueNxt,
				});
			} catch (error) {
				if (!fnIsCurrent()) return defer();
				this._setSaveBlock(canonicalId, {
					reason: "recovery_storage_failed",
					code: error.code || "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
					message: error.message || `Cloud character recovery storage failed.`,
				});
				return {status: RECONCILE_STATUS.BLOCKED, error: {code: error.code, message: error.message}, decisions: plan.decisions};
			}
			if (!fnIsCurrent()) {
				this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
				return defer();
			}
		}

		// ADOPT LIVE — the only externally visible step inside the transaction.
		if (Object.hasOwn(plan.staged, "live") && plan.changedTracks?.live !== false && typeof fnAdoptLive === "function") {
			try {
				fnAdoptLive(structuredClone(plan.staged.live));
			} catch (error) {
				this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
				if (!fnIsCurrent()) return defer();
				return {status: RECONCILE_STATUS.BLOCKED, error: {code: "LIVE_ADOPTION_FAILED", message: error?.message || `Live state could not be updated.`}, decisions: plan.decisions};
			}
		}

		if (stagedRecoveryQueue) this._commitStagedRecoveryCommandQueue(stagedRecoveryQueue);
		this._commitReconciliation({canonicalId, plan, eventId, sequence, isRecoveryQueueCommitted: !!stagedRecoveryQueue});
		return {
			status: RECONCILE_STATUS.APPLIED,
			decisions: plan.decisions,
			liveNext: Object.hasOwn(plan.staged, "live") ? structuredClone(plan.staged.live) : undefined,
			acceptedNext: Object.hasOwn(plan.staged, "accepted") ? structuredClone(plan.staged.accepted) : undefined,
			revisionNext: plan.revisionNext,
			liveChanged: plan.changedTracks?.live !== false,
		};
	}

	_commitReconciliation ({canonicalId, plan, eventId, sequence, isRecoveryQueueCommitted = false}) {
		const book = this._getCoverageBook(canonicalId);
		const operationLegKey = plan.operationLegKey;
		const revision = plan.revisionNext;
		const staged = plan.staged;

		if (Object.hasOwn(staged, "accepted")) {
			const accepted = this._accepted.get(canonicalId);
			this._accepted.set(canonicalId, {...accepted, data: staged.accepted, revision});
			book.acceptedOperationLegIds.add(operationLegKey);
		} else if (plan.decisions.accepted === TRACK_DECISION.COVERED) {
			book.acceptedOperationLegIds.add(operationLegKey);
		}
		const advance = (coverage, hasStaged) => {
			if (!hasStaged && !Number.isInteger(coverage.revision)) return;
			coverage.revision = Math.max(Number.isInteger(coverage.revision) ? coverage.revision : 0, revision);
			markCoverageOperationLeg(coverage, operationLegKey);
			if (Number.isInteger(sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, sequence);
		};
		const markCovered = coverage => {
			markCoverageOperationLeg(coverage, operationLegKey);
			if (Number.isInteger(sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, sequence);
		};
		if (Object.hasOwn(staged, "live")) advance(book.live, true);
		else if (plan.decisions.live === TRACK_DECISION.COVERED) markCovered(book.live);
		if (Object.hasOwn(staged, "latestSubmitted")) {
			this._latestSubmitted.set(canonicalId, staged.latestSubmitted);
			advance(book.latestSubmitted, true);
		} else if (plan.decisions.latestSubmitted === TRACK_DECISION.COVERED) markCovered(book.latestSubmitted);
		if (Object.hasOwn(staged, "recoveredBase")) {
			this._recoveredBases.set(canonicalId, staged.recoveredBase);
			advance(book.recoveredBase, true);
		} else if (plan.decisions.recoveredBase === TRACK_DECISION.COVERED) markCovered(book.recoveredBase);
		if (Object.hasOwn(staged, "failedWrite")) {
			this._failedWrites.set(canonicalId, {...staged.failedWrite, id: canonicalId});
			advance(book.failedWrite, true);
		} else if (plan.decisions.failedWrite === TRACK_DECISION.COVERED) markCovered(book.failedWrite);

		this._commitConflictReconciliation({canonicalId, plan, revision, operationLegKey, sequence});
		if (!isRecoveryQueueCommitted) this._writeRecoveryCoverage(canonicalId);
		if (this._operationConflicts.get(canonicalId)?.operationLegKey === operationLegKey) {
			this._operationConflicts.delete(canonicalId);
			this._clearSaveBlock(canonicalId);
		}
		this._clearRecoveryStorageSaveBlock(canonicalId);
		this._commitAppliedIds({canonicalId, eventId, operationLegKey, sequence});
	}

	/**
	 * Conflict candidates are transformed individually, never uniformly: the revision-conflict and lease paths
	 * already refetch canonical truth containing the operation, so re-applying it there would double-count. Once
	 * the surviving candidates agree, the overlap is recomputed — an overlap that existed only because of the
	 * operation disappears, while genuinely conflicting owner edits remain.
	 */
	_commitConflictReconciliation ({canonicalId, plan, revision, operationLegKey, sequence}) {
		this._commitOneConflictRecord({store: this._conflicts, prefix: "conflict", canonicalId, plan, revision, operationLegKey, sequence, isClearOnResolve: true});
		this._commitOneConflictRecord({store: this._liveConflicts, prefix: "liveConflict", canonicalId, plan, revision, operationLegKey, sequence, isClearOnResolve: false});
	}

	_commitOneConflictRecord ({store, prefix, canonicalId, plan, revision, operationLegKey, sequence, isClearOnResolve}) {
		const conflict = store.get(canonicalId);
		if (!conflict) return;
		const staged = plan.staged;
		const next = {...conflict};
		next.coverage ||= {};
		for (const key of ["base", "local", "server"]) {
			const trackName = `${prefix}${key[0].toUpperCase()}${key.slice(1)}`;
			const coverage = this._getConflictCoverage(conflict, key);
			if (Object.hasOwn(staged, trackName)) {
				next[key] = staged[trackName];
				coverage.revision = Math.max(Number.isInteger(coverage.revision) ? coverage.revision : 0, revision);
			}
			markCoverageOperationLeg(coverage, operationLegKey);
			if (Number.isInteger(sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, sequence);
			next.coverage[key] = serializeCoverage(coverage);
		}
		const serverTrack = `${prefix}Server`;
		if (Object.hasOwn(staged, serverTrack) && next.serverDocument) {
			next.serverDocument = {...next.serverDocument, data: staged[serverTrack], revision};
		}

		const {rebased, isDiscardedIntentPreserved} = this._getConflictRebaseState(next);
		if (!rebased.isConflict && isClearOnResolve && isDiscardedIntentPreserved) {
			store.delete(canonicalId);
			return;
		}
		next.conflicts = rebased.conflicts;
		next.isResolved = !rebased.isConflict;
		store.set(canonicalId, next);
	}

	_commitAppliedIds ({canonicalId, eventId, operationLegKey, sequence = null}) {
		const {events, operationLegs} = this._getAppliedIds(canonicalId);
		if (eventId) events.add(eventId);
		if (operationLegKey) operationLegs.add(operationLegKey);
		if (Number.isInteger(sequence)) {
			const cursor = this._realtimeCursors.get(canonicalId) || {};
			this._realtimeCursors.set(canonicalId, {...cursor, operationWatermark: Math.max(cursor.operationWatermark || 0, sequence)});
		}
	}

	_queuePendingResync ({canonicalId, envelope}) {
		const pending = this._pendingResync.get(canonicalId) || [];
		if (envelope.eventId && pending.some(it => it.eventId === envelope.eventId)) return;
		const operationLegKey = getOperationLegKey({
			operationId: envelope.operationId || envelope.operation?.operationId,
			leg: envelope.leg || CHARACTER_OPERATION_LEGS.TARGET,
			legId: envelope.legId,
		});
		if (operationLegKey && pending.some(it => getOperationLegKey({
			operationId: it.operationId || it.operation?.operationId,
			leg: it.leg || CHARACTER_OPERATION_LEGS.TARGET,
			legId: it.legId,
		}) === operationLegKey)) return;
		if (pending.length >= _PENDING_RESYNC_LIMIT) {
			this._setSaveBlock(canonicalId, {
				reason: "resync_unavailable",
				code: "OPERATION_HISTORY_UNAVAILABLE",
				message: `Too many unreconciled effects. Reload this character to continue saving.`,
			});
			return;
		}
		pending.push(envelope);
		this._pendingResync.set(canonicalId, pending);
		this._setSaveBlock(canonicalId, {
			reason: "resync_required",
			code: "OPERATION_RESYNC_REQUIRED",
			message: `Catching up with campaign effects…`,
		});
	}

	hasPendingResync (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		return (this._pendingResync.get(canonicalId)?.length || 0) > 0;
	}

	_writeRecoveryCoverage (canonicalId) {
		// Current cloud command queues require durable storage; legacy recovery remains best-effort and
		// degrades the next reload to unknown coverage, forcing a resync rather than a silent double-apply.
		const key = this._getRecoveryStorageKey(canonicalId);
		const queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
		const failedWrite = this._failedWrites.get(canonicalId);
		if (queueEntry?.queue.length) {
			this._persistRecoveryCommandQueue(canonicalId, {
				queue: queueEntry.queue,
				isRequired: true,
			});
			return;
		}
		try {
			const raw = this._recoveryStorage?.getItem(key);
			if (!raw) return;
			const parsed = JSON.parse(raw);
			if (!parsed?.snapshot) return;
			const book = this._getCoverageBook(canonicalId);
			// Persisted coverage may only claim a revision for data this write can advance in the same step.
			// The stored snapshot otherwise belongs to a save still in flight, whose document this repository
			// does not own; advancing its coverage alone would let a reload trust pre-operation data as though
			// the effect were already folded in, and then apply the next effect on top of it.
			if (!failedWrite) {
				delete parsed.coverageVersion;
				delete parsed.coverage;
				this._recoveryStorage?.setItem(key, JSON.stringify(parsed));
				return;
			}
			parsed.snapshot = this._getSnapshotData({...structuredClone(failedWrite), id: canonicalId});
			const recoveredBase = this._recoveredBases.get(canonicalId);
			const coverage = {snapshot: serializeCoverage(book.failedWrite)};
			if (recoveredBase) {
				parsed.base = structuredClone(recoveredBase);
				coverage.base = serializeCoverage(book.recoveredBase);
			} else {
				// The stored rebase base belongs to the submit that failed and no longer receives operations, so
				// it is now behind the snapshot. It is a rebase reference rather than user data: dropping it lets
				// the next save fall back to accepted truth, instead of stranding the character in a resync that
				// only exists to repair a document nothing reads.
				delete parsed.base;
				delete coverage.base;
			}
			parsed.coverageVersion = COVERAGE_VERSION;
			parsed.coverage = coverage;
			this._recoveryStorage?.setItem(key, JSON.stringify(parsed));
		} catch {
			// Recovery-storage coverage is best-effort; see above.
		}
	}

	async _pListOperationHistory ({characterId, afterSequence, fnIsCurrent = () => true}) {
		const operations = [];
		let cursor = Math.max(0, afterSequence || 0);
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const campaignId = this._campaignId;
		const initialAccess = this.getCharacterAccess({characterId: canonicalId});
		const isCurrent = () => fnIsCurrent()
			&& this._campaignId === campaignId
			&& (this._canonicalIds.get(characterId) || characterId) === canonicalId
			&& this.getCharacterAccess({characterId: canonicalId}) === initialAccess;
		let requiresOwnerWriteContext = false;
		for (let page = 0; page < _RESYNC_MAX_PAGES; ++page) {
			if (!isCurrent()) return {operations, isComplete: false, isFenced: true, requiresOwnerWriteContext};
			let result;
			try {
				result = await this._api.pListEventPage({campaignId: this._campaignId, afterSequence: cursor, limit: _RESYNC_PAGE_LIMIT});
			} catch (error) {
				if (!isCurrent()) return {operations, isComplete: false, isFenced: true, requiresOwnerWriteContext};
				throw error;
			}
			if (!isCurrent()) return {operations, isComplete: false, isFenced: true, requiresOwnerWriteContext};
			const isOwnerWriteContext = initialAccess === CHARACTER_ACCESS_MODES.OWNER
				&& this.isCharacterReadOnly({characterId: canonicalId}) === false;
			for (const event of result?.events || []) {
				const routing = getCharacterOperationRouting(event, {isOwnerWriteContext});
				if (!routing || routing.status !== "applied") continue;
				operations.push({
					eventId: event.id,
					sequence: event.sequence,
					characterId: routing.characterId,
					leg: routing.leg,
					operationId: routing.operationId,
					operationLegKey: routing.operationLegKey,
					legId: routing.legId,
					changed: routing.payload.changed,
					operation: routing.payload.operation,
					sourceCost: routing.payload.sourceCost,
					resultingCharacterRevision: routing.payload.resultingCharacterRevision,
					targetCharacterId: routing.targetCharacterId,
					isOwnerOnlyFallback: routing.isOwnerOnlyFallback === true,
				});
				if (routing.isOwnerOnlyFallback) requiresOwnerWriteContext = true;
			}
			// The scanned marker is authoritative: a page can be short or empty while later visible events exist,
			// so exhaustion must never be inferred from `events.length`.
			const scanned = Number.isInteger(result?.replay?.scannedThroughSequence)
				? result.replay.scannedThroughSequence
				: Number.isInteger(result?.scannedThroughSequence) ? result.scannedThroughSequence : null;
			const hasMore = result?.replay?.hasMore ?? result?.hasMore ?? false;
			if (!hasMore) return {operations, isComplete: true, requiresOwnerWriteContext};
			if (!Number.isInteger(scanned) || scanned <= cursor) return {operations, isComplete: false, requiresOwnerWriteContext};
			cursor = scanned;
		}
		return {operations, isComplete: false, requiresOwnerWriteContext};
	}

	/**
	 * Bring every track forward without a reload when delivery-time evidence was incomplete.
	 *
	 * Scheduled from a microtask *outside* the delivery that produced the gap, so entering the mutation queue
	 * here chains behind that delivery instead of awaiting a task from within itself, which would deadlock.
	 */
	async pRunPendingResync ({characterId, fnGetLiveData = null, fnAdoptLive = null, fnIsCurrent = () => true}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (!this._pendingResync.get(canonicalId)?.length) return {status: "idle"};
		if (this._resyncInFlight.has(canonicalId)) return {status: "in_flight"};
		this._resyncInFlight.add(canonicalId);
		try {
			return await this._pRunMutation(async () => {
				if (!fnIsCurrent()) return {status: "fenced"};
				const pending = this._pendingResync.get(canonicalId) || [];
				if (!pending.length) return {status: "idle"};

				let canonical;
				let history;
				try {
					await this._pEnsureSession();
					if (!fnIsCurrent()) return {status: "fenced"};
					canonical = await this._api.pGetCharacter({characterId: canonicalId});
					if (!fnIsCurrent()) return {status: "fenced"};
					this._assertCharacterScope(canonical);
					history = await this._pListOperationHistory({
						characterId: canonicalId,
						afterSequence: this._getResyncFloorSequence(canonicalId),
						fnIsCurrent,
					});
				} catch (error) {
					if (!fnIsCurrent()) return {status: "fenced"};
					this._setSaveBlock(canonicalId, {
						reason: "resync_failed",
						code: error?.code || "OPERATION_RESYNC_FAILED",
						message: `Could not catch up with campaign effects. Retry, or reload this character.`,
					});
					return {status: "failed", error: {code: error?.code || "OPERATION_RESYNC_FAILED", message: error?.message}};
				}
				if (
					history.isFenced
					|| !fnIsCurrent()
					|| (history.requiresOwnerWriteContext && !this.isCharacterOwnerWriteContext({characterId: canonicalId}))
				) return {status: "fenced"};

				const known = new Map();
				for (const entry of history.operations) {
					if (entry.characterId === canonicalId) known.set(entry.operationLegKey, entry);
				}
				for (const envelope of pending) {
					const operationLegKey = getOperationLegKey({
						operationId: envelope.operationId || envelope.operation?.operationId,
						leg: envelope.leg || CHARACTER_OPERATION_LEGS.TARGET,
						legId: envelope.legId,
					});
					if (operationLegKey && !known.has(operationLegKey)) known.set(operationLegKey, {...envelope, operationLegKey});
				}
				const ordered = [...known.values()].sort((a, b) => (
					(a.sequence || 0) - (b.sequence || 0)
					|| a.resultingCharacterRevision - b.resultingCharacterRevision
				));

				if (!history.isComplete && ordered.length < pending.length) {
					this._setSaveBlock(canonicalId, {
						reason: "resync_unavailable",
						code: "OPERATION_HISTORY_UNAVAILABLE",
						message: `Campaign effect history is no longer available. Reload this character, or export your local copy.`,
					});
					return {status: "history_unavailable"};
				}

				// Canonical truth is exact and already reflects every operation up to its revision; the dirty
				// tracks only need the ones they are missing. The whole batch is planned against working copies
				// first, adopted into live state once, and only then committed — a partial commit would advance
				// coverage past data the sheet never received, and every later replay would then be suppressed.
				const working = this._buildResyncWorkingSet({
					canonicalId,
					canonical,
					liveData: fnGetLiveData ? fnGetLiveData() : undefined,
				});
				const plan = this._planResyncBatch({canonicalId, working, ordered});
				if (!fnIsCurrent()) return {status: "fenced"};
				if (plan.status !== "planned") {
					this._setSaveBlock(canonicalId, {
						reason: "resync_unavailable",
						code: plan.error?.code || "OPERATION_HISTORY_UNAVAILABLE",
						message: `Campaign effect history is no longer available. Reload this character, or export your local copy.`,
					});
					return {status: "history_unavailable"};
				}

				const recoveryQueueNxt = this._getRecoveryQueueFromWorkingSet({canonicalId, working});
				let stagedRecoveryQueue = null;
				let stagedRevisionlessCoverage = null;
				const revisionlessKeys = plan.applied.filter(entry => entry.changed === false && entry.resultingCharacterRevision == null).map(entry => entry.operationLegKey);
				if (recoveryQueueNxt || revisionlessKeys.length) {
					try {
						if (recoveryQueueNxt) {
							stagedRecoveryQueue = this._stageRecoveryCommandQueue({characterId: canonicalId, queue: recoveryQueueNxt});
						}
						if (revisionlessKeys.length) stagedRevisionlessCoverage = this._stageRevisionlessCoverage({characterId: canonicalId, operationLegKeys: revisionlessKeys});
					} catch (error) {
						this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
						if (!fnIsCurrent()) return {status: "fenced"};
						this._setSaveBlock(canonicalId, {
							reason: "recovery_storage_failed",
							code: error.code || "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
							message: error.message || `Cloud character recovery storage failed.`,
						});
						return {status: "failed", error: {code: error.code, message: error.message}};
					}
					if (!fnIsCurrent()) {
						this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
						this._rollbackRevisionlessCoverage(stagedRevisionlessCoverage);
						return {status: "fenced"};
					}
				}

				const liveNext = working.live?.data;
				const isLiveChanged = plan.applied.some(entry => entry.liveChanged);
				if (isLiveChanged && typeof fnAdoptLive === "function") {
					try {
						fnAdoptLive(structuredClone(liveNext));
					} catch (error) {
						this._rollbackStagedRecoveryCommandQueue(stagedRecoveryQueue);
						this._rollbackRevisionlessCoverage(stagedRevisionlessCoverage);
						if (!fnIsCurrent()) return {status: "fenced"};
						// Nothing has been committed yet, so a retry replays the identical batch.
						return {status: "failed", error: {code: "LIVE_ADOPTION_FAILED", message: error?.message}};
					}
				}

				if (stagedRecoveryQueue) this._commitStagedRecoveryCommandQueue(stagedRecoveryQueue);
				if (stagedRevisionlessCoverage) this._revisionlessCoverage.set(stagedRevisionlessCoverage.key, stagedRevisionlessCoverage.ids);
				this._commitResyncBatch({canonicalId, canonical, plan, isRecoveryQueueCommitted: !!stagedRecoveryQueue});
				this._pendingResync.delete(canonicalId);
				this._clearSaveBlock(canonicalId);
				return {
					status: "recovered",
					appliedCount: plan.applied.length,
					appliedOperations: plan.applied.filter(entry => entry.operation).map(entry => structuredClone(entry.operation)),
					appliedLegs: plan.applied.map(entry => ({
						leg: entry.leg,
						operationId: entry.operationId,
						operationLegKey: entry.operationLegKey,
					})),
					appliedEffects: plan.applied
						.filter(entry => entry.appliedEffect)
						.map(entry => structuredClone(entry.appliedEffect)),
					liveChanged: isLiveChanged,
					liveNext: isLiveChanged ? structuredClone(liveNext) : undefined,
				};
			});
		} finally {
			this._resyncInFlight.delete(canonicalId);
		}
	}

	/** Working copies of every track a resync may advance. Nothing here is repository state yet. */
	_buildResyncWorkingSet ({canonicalId, canonical, liveData}) {
		const book = this._getCoverageBook(canonicalId);
		const acceptedSequence = this._getOperationWatermark(canonicalId, canonical);
		const working = {
			accepted: {
				data: structuredClone(canonical.data),
				coverage: createCoverage({revision: canonical.revision, acceptedSequence}),
			},
		};
		if (liveData !== undefined) working.live = {data: structuredClone(liveData), coverage: this._cloneTrackCoverage(book.live)};
		for (const [name, map, coverageKey] of [
			["latestSubmitted", this._latestSubmitted, "latestSubmitted"],
			["recoveredBase", this._recoveredBases, "recoveredBase"],
			["failedWrite", this._failedWrites, "failedWrite"],
		]) {
			if (!map.has(canonicalId)) continue;
			working[name] = {data: structuredClone(map.get(canonicalId)), coverage: this._cloneTrackCoverage(book[coverageKey])};
		}
		const recoveryQueueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
		for (const [index, command] of (recoveryQueueEntry?.queue || []).entries()) {
			working[this._getRecoveryCommandTrackName({index, part: "base"})] = {
				data: structuredClone(command.submittedBase),
				coverage: this._cloneTrackCoverage(command.submittedBaseCoverage),
			};
			working[this._getRecoveryCommandTrackName({index, part: "snapshot"})] = {
				data: structuredClone(command.submittedSnapshot),
				coverage: this._cloneTrackCoverage(command.submittedSnapshotCoverage),
			};
		}
		for (const [store, prefix] of [[this._conflicts, "conflict"], [this._liveConflicts, "liveConflict"]]) {
			const conflict = store.get(canonicalId);
			if (!conflict) continue;
			for (const key of ["base", "local", "server"]) {
				working[`${prefix}${key[0].toUpperCase()}${key.slice(1)}`] = {
					data: structuredClone(conflict[key]),
					coverage: this._getConflictCoverage(conflict, key),
				};
			}
		}
		for (const track of Object.values(working)) {
			for (const key of this._getRevisionlessCoverage(canonicalId).toArray({limit: 256})) markCoverageOperationLeg(track.coverage, key);
		}
		return working;
	}

	/**
	 * Replay the ordered batch across the working set without touching repository state.
	 *
	 * Returning a failure here leaves every track, id set and recovery record exactly as it was, so a retry
	 * replays the identical batch instead of finding the earlier operations already marked as covered.
	 */
	_planResyncBatch ({canonicalId, working, ordered}) {
		const {events, operationLegs} = this._getAppliedIds(canonicalId);
		const workingEvents = events.clone();
		const workingOperationLegs = operationLegs.clone();
		const applied = [];

		for (const entry of ordered) {
			const liveBefore = working.live ? structuredClone(working.live.data) : null;
			const plan = planOperationLeg({
				tracks: working,
				leg: entry.leg || CHARACTER_OPERATION_LEGS.TARGET,
				operationId: entry.operationId || entry.operation?.operationId,
				legId: entry.legId,
				operationLegKey: entry.operationLegKey,
				changed: entry.changed,
				operation: entry.operation,
				sourceCost: entry.sourceCost,
				resultingCharacterRevision: entry.resultingCharacterRevision,
				eventId: entry.eventId,
				appliedEventIds: workingEvents,
				appliedOperationLegIds: workingOperationLegs,
			});
			if (![RECONCILE_STATUS.APPLIED, RECONCILE_STATUS.SUPPRESSED, RECONCILE_STATUS.COVERAGE_ONLY].includes(plan.status)) {
				return {status: plan.status, error: plan.error};
			}
			const operationLegKey = plan.operationLegKey;
			if (plan.status === RECONCILE_STATUS.COVERAGE_ONLY) {
				for (const track of Object.values(working)) markCoverageOperationLeg(track.coverage, operationLegKey);
				applied.push({...entry, operationLegKey, liveChanged: false, appliedEffect: {operation: entry.operation, legId: entry.legId, operationLegKey, changed: false}});
			}
			if (plan.status === RECONCILE_STATUS.APPLIED) {
				for (const [name, next] of Object.entries(plan.staged)) {
					working[name].data = next;
					const coverage = working[name].coverage;
					coverage.revision = Math.max(Number.isInteger(coverage.revision) ? coverage.revision : 0, plan.revisionNext);
					markCoverageOperationLeg(coverage, operationLegKey);
					if (Number.isInteger(entry.sequence)) coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, entry.sequence);
				}
				for (const [name, decision] of Object.entries(plan.decisions)) {
					if (decision !== TRACK_DECISION.COVERED) continue;
					markCoverageOperationLeg(working[name].coverage, operationLegKey);
					if (Number.isInteger(entry.sequence)) {
						working[name].coverage.acceptedSequence = Math.max(working[name].coverage.acceptedSequence || 0, entry.sequence);
					}
				}
				applied.push({
					...entry,
					leg: plan.leg,
					operationId: plan.operationId,
					operationLegKey,
					liveChanged: Object.hasOwn(plan.staged, "live") && plan.changedTracks?.live !== false,
					...(Object.hasOwn(plan.staged, "live")
						&& plan.operation
						? {
							appliedEffect: {
								operation: structuredClone(entry.operation),
								...(entry.legId ? {legId: entry.legId} : {}),
								changed: plan.changedTracks?.live !== false,
								beforeData: liveBefore,
								afterData: structuredClone(plan.staged.live),
							},
						}
						: {}),
				});
			}
			if (entry.eventId) workingEvents.add(entry.eventId);
			if (operationLegKey) workingOperationLegs.add(operationLegKey);
		}
		return {status: "planned", working, workingEvents, workingOperationLegs, applied};
	}

	/** Publish a fully planned and already-adopted batch. */
	_commitResyncBatch ({canonicalId, canonical, plan, isRecoveryQueueCommitted = false}) {
		const book = this._getCoverageBook(canonicalId);
		const working = plan.working;

		this._accepted.set(canonicalId, {...canonical, data: working.accepted.data, revision: canonical.revision});
		book.acceptedOperationLegIds = working.accepted.coverage.appliedOperationLegIds;
		if (working.live) book.live = working.live.coverage;
		for (const [name, map, coverageKey] of [
			["latestSubmitted", this._latestSubmitted, "latestSubmitted"],
			["recoveredBase", this._recoveredBases, "recoveredBase"],
		]) {
			if (!working[name]) continue;
			map.set(canonicalId, working[name].data);
			book[coverageKey] = working[name].coverage;
		}
		if (working.failedWrite) {
			this._failedWrites.set(canonicalId, {...working.failedWrite.data, id: canonicalId});
			book.failedWrite = working.failedWrite.coverage;
		}
		this._commitResyncConflict({store: this._conflicts, prefix: "conflict", canonicalId, working, isClearOnResolve: true});
		this._commitResyncConflict({store: this._liveConflicts, prefix: "liveConflict", canonicalId, working, isClearOnResolve: false});

		this._appliedEventIds.set(canonicalId, plan.workingEvents);
		this._appliedOperationLegIds.set(canonicalId, plan.workingOperationLegs);

		const sequences = plan.applied.filter(entry => Number.isInteger(entry.resultingCharacterRevision)).map(entry => entry.sequence).filter(Number.isInteger);
		if (sequences.length) {
			const cursor = this._realtimeCursors.get(canonicalId) || {};
			this._realtimeCursors.set(canonicalId, {...cursor, operationWatermark: Math.max(cursor.operationWatermark || 0, ...sequences)});
		}
		if (!isRecoveryQueueCommitted) this._writeRecoveryCoverage(canonicalId);
	}

	_commitResyncConflict ({store, prefix, canonicalId, working, isClearOnResolve}) {
		const conflict = store.get(canonicalId);
		if (!conflict) return;
		const next = {...conflict, coverage: {...(conflict.coverage || {})}};
		for (const key of ["base", "local", "server"]) {
			const track = working[`${prefix}${key[0].toUpperCase()}${key.slice(1)}`];
			if (!track) continue;
			next[key] = track.data;
			next.coverage[key] = serializeCoverage(track.coverage);
		}
		const serverTrack = working[`${prefix}Server`];
		if (serverTrack && next.serverDocument) {
			// The resolvable document seeds accepted truth directly, so its revision must describe the data it
			// now holds. The server track's own coverage is that invariant: it records exactly which operations
			// were folded in, which is not necessarily the fetched canonical revision.
			const revision = serverTrack.coverage?.revision;
			next.serverDocument = {
				...next.serverDocument,
				data: serverTrack.data,
				...(Number.isInteger(revision) ? {revision} : {}),
			};
		}
		const {rebased, isDiscardedIntentPreserved} = this._getConflictRebaseState(next);
		if (!rebased.isConflict && isClearOnResolve && isDiscardedIntentPreserved) {
			store.delete(canonicalId);
			return;
		}
		next.conflicts = rebased.conflicts;
		next.isResolved = !rebased.isConflict;
		store.set(canonicalId, next);
	}

	_getResyncFloorSequence (canonicalId) {
		const book = this._getCoverageBook(canonicalId);
		const tracks = this._buildReconciliationTracks({canonicalId});
		const sequences = [book.live, ...Object.values(tracks).map(track => track.coverage)]
			.map(coverage => coverage?.acceptedSequence);
		if (sequences.some(sequence => !Number.isInteger(sequence))) return 0;
		return sequences.length ? Math.max(0, Math.min(...sequences)) : 0;
	}

	/**
	 * After a save settles, the live document has been merged with canonical truth, so every local track
	 * collapses onto the accepted revision.
	 */
	/**
	 * A committed save may differ from the snapshot it was submitted as, because it was rebased over remote
	 * changes. When no later command is queued, the latest-submitted track is the committed document, so its
	 * data must move with the accepted coverage; otherwise later operations are applied to a stale draft.
	 */
	_settleLatestSubmittedToAccepted (canonicalId) {
		const accepted = this._accepted.get(canonicalId);
		const queue = this._getRecoveryCommandQueueEntry(canonicalId)?.queue || [];
		if (accepted && Number.isInteger(accepted.revision) && queue.length <= 1 && this._latestSubmitted.has(canonicalId)) {
			this._latestSubmitted.set(canonicalId, structuredClone(accepted.data));
		}
		this._syncCoverageToAccepted(canonicalId);
	}

	_syncCoverageToAccepted (canonicalId) {
		const accepted = this._accepted.get(canonicalId);
		if (!accepted || !Number.isInteger(accepted.revision)) return;
		const book = this._getCoverageBook(canonicalId);
		const acceptedSequence = this._getOperationWatermark(canonicalId, accepted);
		book.live = createCoverage({revision: accepted.revision, acceptedSequence, appliedOperationLegIds: book.live.appliedOperationLegIds});
		book.latestSubmitted = createCoverage({revision: accepted.revision, acceptedSequence, appliedOperationLegIds: book.latestSubmitted.appliedOperationLegIds});
	}

	/**
	 * `CHARACTER_LIVE_CONFLICT` is raised by the Character Sheet rather than stored here, so its captured recovery
	 * would go stale if an operation arrived while the modal was open. Registering it gives the candidates the
	 * same per-track classification and transform as an ordinary overlap conflict.
	 */
	registerLiveConflict ({characterId, recovery}) {
		if (typeof characterId !== "string" || !characterId || !recovery) return false;
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const accepted = this._accepted.get(canonicalId);
		const book = this._getCoverageBook(canonicalId);
		this._liveConflicts.set(canonicalId, {
			base: structuredClone(recovery.base ?? recovery.server),
			local: structuredClone(recovery.local),
			server: structuredClone(recovery.server),
			serverDocument: accepted ? structuredClone(accepted) : null,
			conflicts: structuredClone(recovery.conflicts || []),
			coverage: {
				base: serializeCoverage(book.latestSubmitted),
				local: serializeCoverage(book.live),
				server: serializeCoverage(this._getAcceptedCoverage(canonicalId)),
			},
		});
		return true;
	}

	getLiveConflictRecovery (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const recovery = this._liveConflicts.get(canonicalId);
		return recovery ? structuredClone(recovery) : null;
	}

	clearLiveConflict ({characterId}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		return this._liveConflicts.delete(canonicalId);
	}

	// #endregion

	_migrateCharacterIdentity ({fromId, toId}) {
		if (fromId === toId) return;
		const queueEntry = this._getRecoveryCommandQueueEntry(fromId);
		const stagedQueue = queueEntry?.queue.length
			? this._stageRecoveryCommandQueue({
				characterId: fromId,
				queue: queueEntry.queue,
				isRequired: true,
				storageId: toId,
			})
			: null;
		const oldKey = this._getRecoveryStorageKey(fromId);
		const newKey = this._getRecoveryStorageKey(toId);
		let stagedRaw = null;
		if (!stagedQueue && this._recoveryStorage) {
			try {
				const oldRaw = this._recoveryStorage.getItem(oldKey);
				if (oldRaw != null) {
					stagedRaw = {
						oldRaw,
						newRaw: this._recoveryStorage.getItem(newKey),
					};
					this._recoveryStorage.setItem(newKey, oldRaw);
					this._recoveryStorage.removeItem(oldKey);
				}
			} catch (cause) {
				if (stagedRaw) {
					try {
						this._recoveryStorage.setItem(oldKey, stagedRaw.oldRaw);
						if (stagedRaw.newRaw == null) this._recoveryStorage.removeItem(newKey);
						else this._recoveryStorage.setItem(newKey, stagedRaw.newRaw);
					} catch {
						// The original durability error is the actionable failure.
					}
				}
				throw this._getRecoveryStorageError({
					code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
					message: `Cloud character recovery identity could not be stored safely.`,
					cause,
				});
			}
		}

		this._canonicalIds.set(fromId, toId);
		this._recoveryOnlyIds.delete(fromId);
		this._recoveryOnlyIds.delete(toId);
		for (const map of [
			this._accepted,
			this._access,
			this._leases,
			this._conflicts,
			this._failedWrites,
			this._latestSubmitted,
			this._recoveredBases,
		]) {
			if (!map.has(fromId)) continue;
			map.set(toId, map.get(fromId));
			map.delete(fromId);
		}
		for (const map of [this._coverage, this._appliedEventIds, this._appliedOperationLegIds, this._pendingResync, this._realtimeCursors, this._saveBlocks, this._liveConflicts, this._operationConflicts]) {
			if (!map.has(fromId)) continue;
			map.set(toId, map.get(fromId));
			map.delete(fromId);
		}
		if (this._resyncInFlight.delete(fromId)) this._resyncInFlight.add(toId);
		if (stagedQueue) {
			this._commitStagedRecoveryCommandQueue(stagedQueue);
			this._recoveryVersions.delete(oldKey);
			return;
		}
		if (this._recoveryVersions.has(oldKey)) {
			this._recoveryVersions.set(newKey, this._recoveryVersions.get(oldKey));
			this._recoveryVersions.delete(oldKey);
		}
		this._clearObsoleteCharacterAliasState(toId);
	}

	_clearObsoleteCharacterAliasState (canonicalId) {
		const aliases = [...this._canonicalIds]
			.filter(([aliasId, targetId]) => aliasId !== canonicalId && targetId === canonicalId)
			.map(([aliasId]) => aliasId);
		if (!aliases.length) return;
		const maps = [
			this._accepted,
			this._access,
			this._leases,
			this._conflicts,
			this._failedWrites,
			this._latestSubmitted,
			this._recoveredBases,
			this._recoveryCommandQueues,
			this._coverage,
			this._appliedEventIds,
			this._appliedOperationLegIds,
			this._pendingResync,
			this._realtimeCursors,
			this._saveBlocks,
			this._operationConflicts,
			this._liveConflicts,
		];
		for (const aliasId of aliases) {
			for (const map of maps) map.delete(aliasId);
			this._recoveryVersions.delete(this._getRecoveryStorageKey(aliasId));
			this._recoveryOnlyIds.delete(aliasId);
			this._resyncInFlight.delete(aliasId);
		}
	}

	_getRecoveryStoragePrefix () {
		return `hub-character-recovery:${this._scopeKey}:`;
	}

	_getRecoveryStorageKey (characterId) {
		return `${this._getRecoveryStoragePrefix()}${characterId}`;
	}

	_getRecoveryIntent (parsed) {
		if (["create", "patch"].includes(parsed?.intent)) return parsed.intent;
		if (
			!Object.hasOwn(parsed || {}, "queueVersion")
			&& parsed?.snapshot
			&& parsed?.commandKeys?.create
			&& parsed?.commandKeys?.patch
			&& Object.hasOwn(parsed, "base")
		) {
			return parsed.base == null ? "create" : "patch";
		}
		if (
			[_RECOVERY_COMMAND_QUEUE_VERSION, _RECOVERY_COMMAND_QUEUE_COMPACT_LEGACY_VERSION].includes(parsed?.queueVersion)
			&& Object.hasOwn(parsed, "base")
		) {
			return parsed.base == null ? "create" : "patch";
		}
		const firstLegacyCommand = Array.isArray(parsed?.commands) ? parsed.commands[0] : null;
		if (parsed?.queueVersion === _RECOVERY_COMMAND_QUEUE_LEGACY_VERSION && firstLegacyCommand && Object.hasOwn(firstLegacyCommand, "base")) {
			return firstLegacyCommand.base == null ? "create" : "patch";
		}
		return "patch";
	}

	_isUnboundLegacyRecoveryRecord (parsed) {
		return !!parsed
			&& !Object.hasOwn(parsed, "ownerAccountId")
			&& !Object.hasOwn(parsed, "queueVersion")
			&& Object.hasOwn(parsed, "base")
			&& parsed.snapshot
			&& typeof parsed.snapshot === "object"
			&& !Array.isArray(parsed.snapshot)
			&& typeof parsed.commandKeys?.create === "string"
			&& !!parsed.commandKeys.create
			&& typeof parsed.commandKeys?.patch === "string"
			&& !!parsed.commandKeys.patch;
	}

	_getUnboundLegacyRecoveryStorageRecord (characterId) {
		const key = this._getRecoveryStorageKey(characterId);
		const raw = this._recoveryStorage?.getItem(key);
		if (!raw) return null;
		try {
			const parsed = JSON.parse(raw);
			if (!this._isUnboundLegacyRecoveryRecord(parsed)) return null;
			return {key, parsed, intent: this._getRecoveryIntent(parsed)};
		} catch {
			return null;
		}
	}

	_getUnboundLegacyRecoveryIds () {
		if (!this._session?.account?.id || !this._recoveryStorage || typeof this._recoveryStorage.key !== "function") return [];
		const prefix = this._getRecoveryStoragePrefix();
		const out = [];
		for (let i = 0; i < this._recoveryStorage.length; ++i) {
			const key = this._recoveryStorage.key(i);
			if (!key?.startsWith(prefix)) continue;
			const characterId = key.slice(prefix.length);
			const record = this._getUnboundLegacyRecoveryStorageRecord(characterId);
			if (record?.intent === "create") out.push(characterId);
		}
		return out;
	}

	async pListUnboundLegacyRecoveryIds () {
		await this._pEnsureSession();
		return this._getUnboundLegacyRecoveryIds();
	}

	_bindUnboundLegacyRecoveryOwner ({characterId, expectedIntent}) {
		const accountId = this._session?.account?.id;
		if (!accountId) return false;
		const record = this._getUnboundLegacyRecoveryStorageRecord(characterId);
		if (!record || record.intent !== expectedIntent) return false;
		const payload = {
			...record.parsed,
			ownerAccountId: accountId,
			intent: record.intent,
			...(record.intent === "create" ? {clientImportId: characterId} : {}),
		};
		try {
			this._recoveryStorage.setItem(record.key, JSON.stringify(payload));
		} catch (cause) {
			throw this._getRecoveryStorageError({
				code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
				message: `This older cloud character recovery could not be bound safely to the signed-in account.`,
				cause,
			});
		}
		return true;
	}

	async pClaimUnboundLegacyRecovery ({characterId}) {
		await this._pEnsureSession();
		return this._pRunMutation(() => this._bindUnboundLegacyRecoveryOwner({
			characterId,
			expectedIntent: "create",
		}));
	}

	_getRecoveryStorageRecord (characterId, {isRequireOwner = false} = {}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const directKeys = [...new Set([
			this._getRecoveryStorageKey(characterId),
			this._getRecoveryStorageKey(canonicalId),
		])];
		const keys = [...directKeys];
		if (this._recoveryStorage && typeof this._recoveryStorage.key === "function") {
			const prefix = this._getRecoveryStoragePrefix();
			for (let i = 0; i < this._recoveryStorage.length; ++i) {
				const key = this._recoveryStorage.key(i);
				if (key?.startsWith(prefix) && !keys.includes(key)) keys.push(key);
			}
		}
		for (const key of keys) {
			const raw = this._recoveryStorage?.getItem(key);
			if (!raw) continue;
			let parsed;
			try {
				parsed = JSON.parse(raw);
			} catch {
				continue;
			}
			const accountId = this._session?.account?.id || null;
			if (isRequireOwner && (!accountId || parsed?.ownerAccountId !== accountId)) continue;
			if (accountId && parsed?.ownerAccountId !== accountId) continue;
			const isDirect = directKeys.includes(key);
			if (!isDirect && parsed?.clientImportId !== characterId) continue;
			return {key, parsed, intent: this._getRecoveryIntent(parsed)};
		}
		return null;
	}

	_getOwnedRecoveryOnlyCharacterIds () {
		const accountId = this._session?.account?.id;
		if (!accountId || !this._recoveryStorage || typeof this._recoveryStorage.key !== "function") return [];
		const prefix = this._getRecoveryStoragePrefix();
		const out = [];
		for (let i = 0; i < this._recoveryStorage.length; ++i) {
			const key = this._recoveryStorage.key(i);
			if (!key?.startsWith(prefix)) continue;
			try {
				const parsed = JSON.parse(this._recoveryStorage.getItem(key));
				const characterId = key.slice(prefix.length);
				const intent = this._getRecoveryIntent(parsed);
				if (parsed?.ownerAccountId !== accountId) continue;
				if (!this._isMissingServerPatchRecoveryRecord({parsed, intent})
					&& (parsed?.clientImportId !== characterId || intent !== "create")) continue;
				out.push(characterId);
			} catch {
				// Invalid recovery blobs are ignored by the same fail-closed rule as getPendingRecovery.
			}
		}
		return out;
	}

	_getRecoveryCommandQueueEntry (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		for (const key of new Set([characterId, canonicalId])) {
			if (this._recoveryCommandQueues.has(key)) return {key, queue: this._recoveryCommandQueues.get(key)};
		}
		return null;
	}

	_areSameCommandKeys (left, right) {
		return left?.create === right?.create && left?.patch === right?.patch;
	}

	_isSameCommandPayload (command, {snapshot, activity}) {
		return JSON.stringify(command?.submittedSnapshot) === JSON.stringify(snapshot)
			&& JSON.stringify(command?.submittedActivity ?? null) === JSON.stringify(activity ?? null);
	}

	_getRecoveryCommandTrackName ({index, part}) {
		return `${_RECOVERY_COMMAND_TRACK_PREFIX}:${index}:${part}`;
	}

	_getRecoveryStorageError ({code, message, cause = null}) {
		const error = new Error(message);
		error.code = code;
		if (cause) error.cause = cause;
		return error;
	}

	_getRecoveryExport ({characterId, queue}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const commands = queue.map(command => ({
			character: {...structuredClone(command.submittedSnapshot), id: canonicalId},
			activity: structuredClone(command.submittedActivity ?? null),
			...(command.submittedActivity && Number.isFinite(command.activityReplayUntil)
				? {activityReplayUntil: command.activityReplayUntil}
				: {}),
			commandKeys: {...command.commandKeys},
			rulesVersionId: command.submittedRulesVersionId ?? null,
			intent: command.intent || (command.submittedBase == null ? "create" : "patch"),
			state: command.state,
			...(command.recoveryFailureCode
				? {
					failureCode: command.recoveryFailureCode,
					failureOperation: this._getRecoveryFailureOperation(command),
				}
				: {}),
		}));
		return {
			intent: commands[0]?.intent || "patch",
			character: structuredClone(commands.at(-1)?.character || {id: canonicalId}),
			commands,
		};
	}

	_getRecoveryQueuePayload ({queue, version}) {
		if (queue.length > _RECOVERY_COMMAND_QUEUE_LIMIT) {
			throw this._getRecoveryStorageError({
				code: "CHARACTER_RECOVERY_LIMIT",
				message: `Too many cloud character changes are waiting to save. Wait for the current save to finish, then retry.`,
			});
		}
		const first = queue[0];
		let previousSnapshot = structuredClone(first.submittedBase);
		let previousCoverage = this._cloneTrackCoverage(first.submittedBaseCoverage);
		const commands = queue.map(command => {
			if (diffJson(previousSnapshot, command.submittedBase).length
				|| JSON.stringify(serializeCoverage(previousCoverage)) !== JSON.stringify(serializeCoverage(command.submittedBaseCoverage))) {
				throw this._getRecoveryStorageError({
					code: "CHARACTER_RECOVERY_INTEGRITY",
					message: `Cloud character recovery history is inconsistent. Reload or export the character before retrying.`,
				});
			}
			const commandPatches = diffJson(command.submittedBase, command.submittedSnapshot);
			const out = {
				patches: commandPatches,
				activity: structuredClone(command.submittedActivity),
				...(command.submittedActivity && Number.isFinite(command.activityReplayUntil)
					? {activityReplayUntil: command.activityReplayUntil}
					: {}),
				commandKeys: {...command.commandKeys},
				rulesVersionId: command.submittedRulesVersionId ?? null,
				...(command.isExactRequestUnproven ? {isExactRequestUnproven: true} : {}),
				...(command.recoveryFailureCode ? {recoveryFailureCode: command.recoveryFailureCode} : {}),
				...(command.recoveryFailureOperation ? {recoveryFailureOperation: command.recoveryFailureOperation} : {}),
				...(command.outboundPatch
					? {
						outboundPatch: {
							baseRevision: command.outboundPatch.baseRevision,
							...(JSON.stringify(command.outboundPatch.patches) === JSON.stringify(commandPatches)
								? {}
								: {patches: structuredClone(command.outboundPatch.patches)}),
						},
					}
					: {}),
				state: command.state,
				snapshotCoverage: serializeCoverage(command.submittedSnapshotCoverage),
			};
			previousSnapshot = structuredClone(command.submittedSnapshot);
			previousCoverage = this._cloneTrackCoverage(command.submittedSnapshotCoverage);
			return out;
		});
		const intent = first.intent || (first.submittedBase == null ? "create" : "patch");
		const payload = {
			version,
			queueVersion: _RECOVERY_COMMAND_QUEUE_VERSION,
			intent,
			...(this._session?.account?.id ? {ownerAccountId: this._session.account.id} : {}),
			...(intent === "create" && first.requestedId ? {clientImportId: first.requestedId} : {}),
			base: structuredClone(first.submittedBase),
			baseCoverage: serializeCoverage(first.submittedBaseCoverage),
			commands,
		};
		const raw = JSON.stringify(payload);
		const byteLength = new TextEncoder().encode(raw).byteLength;
		if (byteLength > _RECOVERY_COMMAND_QUEUE_MAX_BYTES) {
			throw this._getRecoveryStorageError({
				code: "CHARACTER_RECOVERY_LIMIT",
				message: `Cloud character recovery is full. Wait for the current save to finish, then retry.`,
			});
		}
		return raw;
	}

	_hydrateRecoveryCommand ({characterId, raw}) {
		const isCoverageKnown = [1, COVERAGE_VERSION].includes(raw.coverageVersion) && !!raw.coverage;
		return {
			requestedId: characterId,
			submittedSnapshot: structuredClone(raw.snapshot),
			submittedActivity: structuredClone(raw.activity ?? null),
			submittedBase: structuredClone(raw.base ?? null),
			submittedBaseCoverage: isCoverageKnown ? deserializeCoverage(raw.coverage.base) : createCoverage(),
			submittedSnapshotCoverage: isCoverageKnown ? deserializeCoverage(raw.coverage.snapshot) : createCoverage(),
			commandKeys: {...raw.commandKeys},
			submittedRulesVersionId: raw.rulesVersionId ?? null,
			activityReplayUntil: Number.isFinite(raw.activityReplayUntil) ? raw.activityReplayUntil : null,
			isExactRequestUnproven: raw.isExactRequestUnproven === true
				|| !Object.hasOwn(raw, "rulesVersionId")
				|| !raw.outboundPatch,
			recoveryFailureCode: typeof raw.recoveryFailureCode === "string" && raw.recoveryFailureCode
				? raw.recoveryFailureCode
				: null,
			recoveryFailureOperation: ["create", "patch"].includes(raw.recoveryFailureOperation)
				? raw.recoveryFailureOperation
				: null,
			outboundPatch: raw.outboundPatch
				? {
					baseRevision: raw.outboundPatch.baseRevision,
					patches: structuredClone(raw.outboundPatch.patches || diffJson(raw.base, raw.snapshot)),
				}
				: null,
			state: ["failed", "conflict"].includes(raw.state) ? raw.state : "pending",
			intent: raw.intent || (Object.hasOwn(raw, "base") && raw.base == null ? "create" : "patch"),
		};
	}

	_hydrateCompactRecoveryQueue ({characterId, parsed}) {
		if (!Array.isArray(parsed.commands) || !parsed.commands.length || parsed.commands.length > _RECOVERY_COMMAND_QUEUE_LIMIT) return null;
		const isLegacyQueue = parsed.queueVersion === _RECOVERY_COMMAND_QUEUE_COMPACT_LEGACY_VERSION;
		let base = structuredClone(parsed.base ?? null);
		let baseCoverage = deserializeCoverage(parsed.baseCoverage);
		const initialIntent = this._getRecoveryIntent(parsed);
		const createRequestedId = initialIntent === "create"
			&& typeof parsed.clientImportId === "string"
			&& parsed.clientImportId
			? parsed.clientImportId
			: characterId;
		const queue = [];
		for (const [index, raw] of parsed.commands.entries()) {
			if (!Array.isArray(raw?.patches) || !raw?.commandKeys?.create || !raw?.commandKeys?.patch) return null;
			const intent = index ? "patch" : initialIntent;
			const isUnsubmittedLegacyPatch = isLegacyQueue
				&& intent === "patch"
				&& raw.state === "pending"
				&& Object.hasOwn(raw, "rulesVersionId")
				&& !raw.outboundPatch;
			const snapshot = applyJsonPatch(base, raw.patches);
			const snapshotCoverage = deserializeCoverage(raw.snapshotCoverage);
			queue.push({
				requestedId: intent === "create" ? createRequestedId : characterId,
				submittedSnapshot: structuredClone(snapshot),
				submittedActivity: structuredClone(raw.activity ?? null),
				submittedBase: structuredClone(base),
				submittedBaseCoverage: this._cloneTrackCoverage(baseCoverage),
				submittedSnapshotCoverage: this._cloneTrackCoverage(snapshotCoverage),
				commandKeys: {...raw.commandKeys},
				submittedRulesVersionId: isUnsubmittedLegacyPatch && !Object.hasOwn(raw, "rulesVersionId")
					? this._fnGetRulesVersionId()
					: raw.rulesVersionId ?? null,
				activityReplayUntil: Number.isFinite(raw.activityReplayUntil)
					? raw.activityReplayUntil
					: (isUnsubmittedLegacyPatch && raw.activity
						? this._fnNow() + this._activityReplayWindowMs
						: null),
				isExactRequestUnproven: raw.isExactRequestUnproven === true || (
					isLegacyQueue
					&& !isUnsubmittedLegacyPatch
					&& (
						!Object.hasOwn(raw, "rulesVersionId")
						|| (intent === "patch" && !raw.outboundPatch)
					)
				),
				recoveryFailureCode: typeof raw.recoveryFailureCode === "string" && raw.recoveryFailureCode
					? raw.recoveryFailureCode
					: null,
				recoveryFailureOperation: ["create", "patch"].includes(raw.recoveryFailureOperation)
					? raw.recoveryFailureOperation
					: null,
				outboundPatch: raw.outboundPatch
					? {
						baseRevision: raw.outboundPatch.baseRevision,
						patches: structuredClone(raw.outboundPatch.patches || raw.patches),
					}
					: null,
				state: ["failed", "conflict"].includes(raw.state) ? raw.state : "pending",
				intent,
			});
			base = structuredClone(snapshot);
			baseCoverage = this._cloneTrackCoverage(snapshotCoverage);
		}
		return queue;
	}

	_isActivityReplayUnavailable (command) {
		if (!command?.submittedActivity) return false;
		return command.isExactRequestUnproven
			|| !Number.isFinite(command.activityReplayUntil)
			|| this._fnNow() >= command.activityReplayUntil;
	}

	_isRecoveryResolutionRequired (command) {
		return !!command?.recoveryFailureCode || this._isActivityReplayUnavailable(command);
	}

	_getRecoveryFailureOperation (command) {
		if (["create", "patch"].includes(command?.recoveryFailureOperation)) return command.recoveryFailureOperation;
		return command?.outboundPatch || command?.intent === "patch" ? "patch" : "create";
	}

	_isMissingServerPatchRecoveryCommand (command) {
		return this._getRecoveryFailureOperation(command) === "patch"
			&& ["CHARACTER_NOT_FOUND", "IDEMPOTENCY_RESULT_GONE"].includes(command?.recoveryFailureCode);
	}

	_isMissingServerPatchRecoveryRecord (record) {
		const command = record?.parsed?.commands?.[0];
		if (!command) return false;
		return this._isMissingServerPatchRecoveryCommand({
			...command,
			intent: command.intent || record.intent,
		});
	}

	_getRecoveryRecordCharacterId (record) {
		const prefix = this._getRecoveryStoragePrefix();
		if (!record?.key?.startsWith(prefix)) return null;
		return record.key.slice(prefix.length) || null;
	}

	_assertActivityReplayAvailable ({characterId, command}) {
		if (!this._isActivityReplayUnavailable(command)) return;
		const queueEntry = this._getRecoveryCommandQueueEntry(characterId);
		throw this._getBlockedRecoveryError({
			characterId,
			queue: queueEntry?.queue || [command],
			command,
		});
	}

	_getRecoveryResolutionMessage (command) {
		if (command?.recoveryFailureCode) {
			return `This recovered command cannot be retried safely after ${command.recoveryFailureCode}. Export the local character, then load server state to discard the blocked recovery.`;
		}
		if (command?.isExactRequestUnproven) {
			return `This recovered activity cannot be retried safely because the earlier browser version did not store its exact request. Export the local character, then load server state to discard the blocked recovery.`;
		}
		return `This recovered activity cannot be retried safely because its 23-hour replay window expired. Export the local character, then load server state to discard the blocked recovery.`;
	}

	_getBlockedRecoveryError ({characterId, queue, command = queue[0]}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const recovery = this._getRecoveryExport({characterId: canonicalId, queue});
		const message = this._getRecoveryResolutionMessage(command);
		this._setSaveBlock(canonicalId, {
			reason: command?.recoveryFailureCode
				? "failed_request_unavailable"
				: (command?.isExactRequestUnproven ? "exact_request_unavailable" : "activity_replay_expired"),
			code: "CHARACTER_RECOVERY_EXACT_REQUEST_UNAVAILABLE",
			message,
			recovery,
		});
		const error = this._getRecoveryStorageError({
			code: "CHARACTER_RECOVERY_EXACT_REQUEST_UNAVAILABLE",
			message,
		});
		error.recovery = recovery;
		return error;
	}

	_isDefinitiveRecoveryFailure (error) {
		return _DEFINITIVE_RECOVERY_FAILURE_CODES.has(error?.code);
	}

	_replaceRecoveryCommandHead ({
		characterId,
		command,
		submittedBase,
		submittedSnapshot,
		submittedBaseCoverage,
		submittedSnapshotCoverage,
		rulesVersionId,
		rotateKey,
		outboundPatch = null,
		isStripCarryAuthority = false,
	}) {
		const entry = this._getRecoveryCommandQueueEntry(characterId);
		if (!entry?.queue.length || !this._areSameCommandKeys(entry.queue[0].commandKeys, command.commandKeys)) {
			throw new Error(`Character recovery command queue changed during serialized replacement.`);
		}
		const headSnapshot = structuredClone(submittedSnapshot);
		if (isStripCarryAuthority) stripCarryAuthority(headSnapshot);
		const previousCommandKeys = command.commandKeys;
		const commandKeys = {...previousCommandKeys, [rotateKey]: crypto.randomUUID()};
		const head = {
			...command,
			commandKeys,
			submittedRulesVersionId: rulesVersionId ?? null,
			submittedBase: structuredClone(submittedBase),
			submittedBaseCoverage: this._cloneTrackCoverage(submittedBaseCoverage),
			submittedSnapshot: headSnapshot,
			submittedSnapshotCoverage: this._cloneTrackCoverage(submittedSnapshotCoverage),
			outboundPatch: outboundPatch
				? {
					baseRevision: outboundPatch.baseRevision,
					patches: structuredClone(outboundPatch.patches),
				}
				: null,
			recoveryFailureCode: null,
			recoveryFailureOperation: null,
			state: "pending",
		};
		const queueNxt = [head];
		let previousSnapshot = structuredClone(head.submittedSnapshot);
		let previousCoverage = this._cloneTrackCoverage(head.submittedSnapshotCoverage);
		for (const pending of entry.queue.slice(1)) {
			const rebased = this._rebaseAuthoritativeCandidate({
				base: pending.submittedBase,
				local: pending.submittedSnapshot,
				remote: previousSnapshot,
				isPreserveLocalOnConflict: true,
			}).document;
			if (isStripCarryAuthority) stripCarryAuthority(rebased);
			const submittedSnapshotCoverageNxt = this._cloneTrackCoverage(pending.submittedSnapshotCoverage);
			if (Number.isInteger(previousCoverage.revision)) submittedSnapshotCoverageNxt.revision = previousCoverage.revision;
			if (Number.isInteger(previousCoverage.acceptedSequence)) {
				submittedSnapshotCoverageNxt.acceptedSequence = Math.max(
					submittedSnapshotCoverageNxt.acceptedSequence || 0,
					previousCoverage.acceptedSequence,
				);
			}
			const next = {
				...pending,
				submittedBase: structuredClone(previousSnapshot),
				submittedBaseCoverage: this._cloneTrackCoverage(previousCoverage),
				submittedSnapshot: structuredClone(rebased),
				submittedSnapshotCoverage: submittedSnapshotCoverageNxt,
				outboundPatch: null,
				state: "pending",
			};
			queueNxt.push(next);
			previousSnapshot = structuredClone(next.submittedSnapshot);
			previousCoverage = this._cloneTrackCoverage(next.submittedSnapshotCoverage);
		}
		this._persistRecoveryCommandQueue(characterId, {queue: queueNxt, isRequired: true});
		Object.assign(previousCommandKeys, commandKeys);
		Object.assign(command, head, {commandKeys: previousCommandKeys});
		return this._getRecoveryCommandQueueEntry(characterId).queue[0];
	}

	_stageRecoveryCommandQueue ({characterId, queue, isRequired = queue.length > 0, storageId = null}) {
		const canonicalId = storageId || this._canonicalIds.get(characterId) || characterId;
		const entry = this._getRecoveryCommandQueueEntry(characterId);
		const key = storageId || entry?.key || canonicalId;
		const aliasIds = [...this._canonicalIds]
			.filter(([aliasId, targetId]) => aliasId !== canonicalId && targetId === canonicalId)
			.map(([aliasId]) => aliasId);
		const recoveryKeys = [...new Set([
			this._getRecoveryStorageKey(characterId),
			this._getRecoveryStorageKey(this._canonicalIds.get(characterId) || characterId),
			this._getRecoveryStorageKey(canonicalId),
			this._getRecoveryStorageKey(entry?.key || key),
			this._getRecoveryStorageKey(key),
			...aliasIds.map(aliasId => this._getRecoveryStorageKey(aliasId)),
		])];
		const recoveryKey = this._getRecoveryStorageKey(key);
		const version = (this._recoveryVersions.get(recoveryKey) || 0) + 1;
		const nextRaw = queue.length ? this._getRecoveryQueuePayload({queue, version}) : null;
		if (!this._recoveryStorage) {
			if (isRequired) {
				throw this._getRecoveryStorageError({
					code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
					message: `This cloud character change cannot be saved safely because browser recovery storage is unavailable.`,
				});
			}
			return {characterId, canonicalId, key, queue, recoveryKey, recoveryKeys, version, isStored: false, previous: new Map()};
		}

		let previous;
		try {
			previous = new Map(recoveryKeys.map(storageKey => [storageKey, this._recoveryStorage.getItem(storageKey)]));
			for (const storageKey of recoveryKeys) {
				if (storageKey === recoveryKey && nextRaw != null) this._recoveryStorage.setItem(storageKey, nextRaw);
				else this._recoveryStorage.removeItem(storageKey);
			}
		} catch (cause) {
			for (const [storageKey, raw] of previous || []) {
				try {
					if (raw == null) this._recoveryStorage.removeItem(storageKey);
					else this._recoveryStorage.setItem(storageKey, raw);
				} catch {
					// The original durability error is the actionable failure.
				}
			}
			if (isRequired) {
				throw this._getRecoveryStorageError({
					code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
					message: `This cloud character change cannot be saved safely because browser recovery storage is full or unavailable.`,
					cause,
				});
			}
			return {characterId, canonicalId, key, queue, recoveryKey, recoveryKeys, version, isStored: false, previous};
		}
		return {characterId, canonicalId, key, queue, recoveryKey, recoveryKeys, version, isStored: true, previous};
	}

	_rollbackStagedRecoveryCommandQueue (staged) {
		if (!staged?.isStored || !this._recoveryStorage) return;
		for (const [storageKey, raw] of staged.previous) {
			try {
				if (raw == null) this._recoveryStorage.removeItem(storageKey);
				else this._recoveryStorage.setItem(storageKey, raw);
			} catch {
				this._setSaveBlock(staged.canonicalId, {
					reason: "recovery_storage_failed",
					code: "CHARACTER_RECOVERY_STORAGE_UNAVAILABLE",
					message: `Cloud character recovery storage failed. Reload or export this character before continuing.`,
				});
			}
		}
	}

	_commitStagedRecoveryCommandQueue (staged) {
		const {characterId, canonicalId, key, queue, recoveryKey, recoveryKeys, version, isStored} = staged;
		this._recoveryCommandQueues.delete(characterId);
		this._recoveryCommandQueues.delete(canonicalId);
		this._recoveryCommandQueues.delete(key);
		if (!queue.length) {
			this._failedWrites.delete(characterId);
			this._failedWrites.delete(canonicalId);
			this._failedWrites.delete(key);
			this._recoveredBases.delete(characterId);
			this._recoveredBases.delete(canonicalId);
			this._recoveredBases.delete(key);
			this._getCoverageBook(canonicalId).failedWrite = createCoverage();
			for (const storageKey of recoveryKeys) this._recoveryVersions.delete(storageKey);
			this._clearObsoleteCharacterAliasState(canonicalId);
			return;
		}
		this._recoveryCommandQueues.set(key, queue);
		const latest = queue.at(-1);
		this._failedWrites.set(key, {...structuredClone(latest.submittedSnapshot), id: key});
		this._getCoverageBook(key).failedWrite = this._cloneTrackCoverage(latest.submittedSnapshotCoverage);
		if (isStored) this._recoveryVersions.set(recoveryKey, version);
		this._clearObsoleteCharacterAliasState(canonicalId);
	}

	_commitRecoveryCommandQueueInMemory ({characterId, queue}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const entry = this._getRecoveryCommandQueueEntry(characterId);
		const key = entry?.key || canonicalId;
		this._commitStagedRecoveryCommandQueue({
			characterId,
			canonicalId,
			key,
			queue,
			recoveryKey: `hub-character-recovery:${this._scopeKey}:${key}`,
			recoveryKeys: [...new Set([
				`hub-character-recovery:${this._scopeKey}:${characterId}`,
				`hub-character-recovery:${this._scopeKey}:${canonicalId}`,
				`hub-character-recovery:${this._scopeKey}:${key}`,
			])],
			version: this._recoveryVersions.get(`hub-character-recovery:${this._scopeKey}:${key}`) || 0,
			isStored: false,
		});
	}

	_persistRecoveryCommandQueue (characterId, {queue = null, isRequired} = {}) {
		const entry = this._getRecoveryCommandQueueEntry(characterId);
		const queueNxt = queue || entry?.queue || [];
		const staged = this._stageRecoveryCommandQueue({
			characterId,
			queue: queueNxt,
			...(isRequired == null ? {} : {isRequired}),
		});
		this._commitStagedRecoveryCommandQueue({...staged, characterId});
		return staged;
	}

	_prepareRecoveryPatchCommand ({
		characterId,
		command,
		baseRevision,
		patches,
		isRotateKey = false,
		rulesVersionId = command.submittedRulesVersionId ?? null,
	}) {
		const previousPatchKey = command.commandKeys.patch;
		const previousOutboundPatch = command.outboundPatch;
		const previousRulesVersionId = command.submittedRulesVersionId;
		if (isRotateKey) command.commandKeys.patch = crypto.randomUUID();
		command.submittedRulesVersionId = rulesVersionId;
		command.outboundPatch = {
			baseRevision,
			patches: structuredClone(patches),
		};
		try {
			this._persistRecoveryCommandQueue(characterId, {isRequired: true});
		} catch (error) {
			command.commandKeys.patch = previousPatchKey;
			command.outboundPatch = previousOutboundPatch;
			command.submittedRulesVersionId = previousRulesVersionId;
			throw error;
		}
		return {
			baseRevision,
			patches: structuredClone(patches),
			idempotencyKey: command.commandKeys.patch,
		};
	}

	_prepareRecoveryCreateCommand ({characterId, command, rulesVersionId}) {
		const previousCreateKey = command.commandKeys.create;
		const previousRulesVersionId = command.submittedRulesVersionId;
		command.commandKeys.create = crypto.randomUUID();
		command.submittedRulesVersionId = rulesVersionId;
		try {
			this._persistRecoveryCommandQueue(characterId, {isRequired: true});
		} catch (error) {
			command.commandKeys.create = previousCreateKey;
			command.submittedRulesVersionId = previousRulesVersionId;
			throw error;
		}
		return {
			idempotencyKey: command.commandKeys.create,
			rulesVersionId: command.submittedRulesVersionId ?? null,
		};
	}

	_getRulesVersionAfterStaleRejection ({error, previousRulesVersionId}) {
		const details = error?.details;
		const rulesVersionId = details && Object.hasOwn(details, "activeRulesVersionId")
			? details.activeRulesVersionId
			: (details?.policyIdentity?.id ?? this._fnGetRulesVersionId());
		return rulesVersionId === previousRulesVersionId
			? {isChanged: false, rulesVersionId}
			: {isChanged: true, rulesVersionId};
	}

	async _pExecuteUpsertCommand (command) {
		let {
			requestedId,
			submittedSnapshot,
			submittedActivity,
			commandKeys,
			submittedBase,
			submittedBaseCoverage,
			submittedSnapshotCoverage,
		} = command;
		let submittedRulesVersionId = command.submittedRulesVersionId ?? null;
		let canonicalId = this._canonicalIds.get(requestedId) || requestedId;
		if (canonicalId !== requestedId) {
			this._migrateCharacterIdentity({fromId: requestedId, toId: canonicalId});
		}
		let characterNxt = {...structuredClone(submittedSnapshot), id: canonicalId};
		const existingConflict = this._conflicts.get(canonicalId);
		if (existingConflict) {
			existingConflict.local = this._rebaseAuthoritativeCandidate({
				base: existingConflict.base,
				local: this._getSnapshotData(characterNxt),
				remote: existingConflict.server,
				isPreserveLocalOnConflict: true,
			}).document;
			const conflict = new Error(`Character conflict requires explicit resolution.`);
			conflict.code = "CHARACTER_CONFLICT";
			conflict.recovery = structuredClone(existingConflict);
			throw conflict;
		}
		if (this._isRecoveryResolutionRequired(command)) {
			const queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
			throw this._getBlockedRecoveryError({
				characterId: canonicalId,
				queue: queueEntry?.queue || [command],
				command,
			});
		}
		if (command.isExactRequestUnproven) {
			const previousCommandKeys = {...command.commandKeys};
			const previousRulesVersionId = command.submittedRulesVersionId;
			const previousOutboundPatch = command.outboundPatch;
			command.commandKeys.create = crypto.randomUUID();
			command.commandKeys.patch = crypto.randomUUID();
			command.submittedRulesVersionId = this._fnGetRulesVersionId();
			command.outboundPatch = null;
			command.isExactRequestUnproven = false;
			try {
				this._persistRecoveryCommandQueue(requestedId, {isRequired: true});
			} catch (error) {
				command.commandKeys.create = previousCommandKeys.create;
				command.commandKeys.patch = previousCommandKeys.patch;
				command.submittedRulesVersionId = previousRulesVersionId;
				command.outboundPatch = previousOutboundPatch;
				command.isExactRequestUnproven = true;
				throw error;
			}
			submittedRulesVersionId = command.submittedRulesVersionId ?? null;
		}
		await this._pEnsureSession();
		let accepted = this._accepted.get(canonicalId);
		let isCreatedNow = false;
		if (!accepted) {
			let notFoundError = null;
			if (command.intent !== "create") {
				try {
					await this.pGet({characterId: canonicalId});
					accepted = this._accepted.get(canonicalId);
				} catch (error) {
					if (error?.code !== "CHARACTER_NOT_FOUND") throw error;
					notFoundError = error;
				}
			}
			if (!accepted) {
				if (command.intent !== "create") throw notFoundError;
				const pCreate = ({rulesVersionId, idempotencyKey}) => this._api.pCreateCharacter({
					clientImportId: requestedId,
					campaignId: this._campaignId,
					data: this._getSnapshotData(characterNxt),
					rulesVersionId,
					idempotencyKey,
				});
				let created;
				try {
					this._assertActivityReplayAvailable({characterId: requestedId, command});
					created = await pCreate({
						rulesVersionId: submittedRulesVersionId,
						idempotencyKey: commandKeys.create,
					});
				} catch (error) {
					if (error?.code === "RULES_VERSION_STALE") {
						const rulesRefresh = this._getRulesVersionAfterStaleRejection({
							error,
							previousRulesVersionId: submittedRulesVersionId,
						});
						if (!rulesRefresh.isChanged) throw error;
						this._assertActivityReplayAvailable({characterId: requestedId, command});
						const retry = this._prepareRecoveryCreateCommand({
							characterId: requestedId,
							command,
							rulesVersionId: rulesRefresh.rulesVersionId,
						});
						submittedRulesVersionId = retry.rulesVersionId;
						this._assertActivityReplayAvailable({characterId: requestedId, command});
						created = await pCreate(retry);
					} else if (error?.code === "POLICY_VERSION_STALE") {
						const accountId = this._session?.account?.id;
						const characters = await this._api.pListCharacters({campaignId: this._campaignId});
						const canonical = characters.find(character => (
							character.ownerAccountId === accountId
							&& character.clientImportId === requestedId
						));
						if (canonical) {
							this._assertCharacterScope(canonical);
							created = {character: canonical};
						} else {
							const rulesRefresh = this._getRulesVersionAfterStaleRejection({
								error,
								previousRulesVersionId: submittedRulesVersionId,
							});
							this._assertActivityReplayAvailable({characterId: requestedId, command});
							const sanitizedSnapshot = stripCarryAuthority(structuredClone(submittedSnapshot));
							command = this._replaceRecoveryCommandHead({
								characterId: requestedId,
								command,
								submittedBase: null,
								submittedSnapshot: sanitizedSnapshot,
								submittedBaseCoverage,
								submittedSnapshotCoverage,
								rulesVersionId: rulesRefresh.rulesVersionId,
								rotateKey: "create",
								isStripCarryAuthority: true,
							});
							({
								submittedSnapshot,
								commandKeys,
								submittedBase,
								submittedBaseCoverage,
								submittedSnapshotCoverage,
							} = command);
							submittedRulesVersionId = command.submittedRulesVersionId ?? null;
							characterNxt = {...structuredClone(submittedSnapshot), id: canonicalId};
							this._assertActivityReplayAvailable({characterId: requestedId, command});
							created = await pCreate({
								rulesVersionId: submittedRulesVersionId,
								idempotencyKey: commandKeys.create,
							});
						}
					} else throw error;
				}
				canonicalId = created.character.id;
				this._migrateCharacterIdentity({fromId: requestedId, toId: canonicalId});
				this._accepted.set(canonicalId, created.character);
				this._access.set(canonicalId, CHARACTER_ACCESS_MODES.OWNER);
				accepted = created.character;
				isCreatedNow = true;
			}
		}
		const submittedDesired = this._getSnapshotData(characterNxt);
		const effectiveSubmittedBase = submittedBase || (command.intent === "create" && !isCreatedNow ? submittedSnapshot : null);
		const isRetryingPreparedPatch = !!command.outboundPatch;
		let desired = submittedDesired;
		let submittedRebase = null;
		if (effectiveSubmittedBase) {
			submittedRebase = this._rebaseOwnerCandidate({
				base: effectiveSubmittedBase,
				local: desired,
				remote: accepted.data,
			});
			if (submittedRebase.isConflict && !isRetryingPreparedPatch) {
				const recovery = {
					base: effectiveSubmittedBase,
					local: this._rebaseAuthoritativeCandidate({
						base: effectiveSubmittedBase,
						local: desired,
						remote: accepted.data,
						isPreserveLocalOnConflict: true,
					}).document,
					server: structuredClone(accepted.data),
					serverDocument: structuredClone(accepted),
					conflicts: submittedRebase.conflicts,
					coverage: {
						base: serializeCoverage(submittedBaseCoverage),
						local: serializeCoverage(submittedSnapshotCoverage),
						server: serializeCoverage(this._getAcceptedCoverage(canonicalId)),
					},
				};
				this._conflicts.set(canonicalId, recovery);
				const conflict = new Error(`Character changed remotely on overlapping fields.`);
				conflict.code = "CHARACTER_CONFLICT";
				conflict.recovery = structuredClone(recovery);
				throw conflict;
			}
			desired = submittedRebase.isConflict
				? this._rebaseAuthoritativeCandidate({
					base: effectiveSubmittedBase,
					local: desired,
					remote: accepted.data,
					isPreserveLocalOnConflict: true,
				}).document
				: submittedRebase.document;
		} else if (this._areCharacterCandidatesSemanticallyEqual(desired, accepted.data)) {
			desired = structuredClone(accepted.data);
		}
		// A recursive diff never emits a whole-block `/carry` op, which is the only signal
		// the server accepts as "this writer understands carry authority". Without this
		// normalisation an ordinary save strips the summary it is actually carrying.
		const patches = withRootCarryWrite({patches: diffJson(accepted.data, desired), document: desired, base: accepted.data});
		if (!patches.length && !submittedActivity && !isRetryingPreparedPatch) {
			this._settleLatestSubmittedToAccepted(canonicalId);
			return this._getData(accepted);
		}
		const outboundPatch = isRetryingPreparedPatch
			? {
				baseRevision: command.outboundPatch.baseRevision,
				patches: structuredClone(command.outboundPatch.patches),
				idempotencyKey: commandKeys.patch,
			}
			: this._prepareRecoveryPatchCommand({
				characterId: canonicalId,
				command,
				baseRevision: accepted.revision,
				patches,
			});
		let result;
		try {
			const lease = await this.pAcquireLease({characterId: canonicalId});
			this._assertActivityReplayAvailable({characterId: canonicalId, command});
			result = await this._api.pPatchCharacter({
				characterId: canonicalId,
				baseRevision: outboundPatch.baseRevision,
				leaseEpoch: lease.epoch,
				patches: outboundPatch.patches,
				activity: submittedActivity,
				rulesVersionId: submittedRulesVersionId,
				idempotencyKey: outboundPatch.idempotencyKey,
			});
		} catch (error) {
			if (["LEASE_HELD", "LEASE_FENCED", "LEASE_EXPIRED"].includes(error?.code)) {
				const canonical = await this._api.pGetCharacter({characterId: canonicalId});
				const recovery = {
					base: structuredClone(accepted.data),
					local: desired,
					server: structuredClone(canonical.data),
					serverDocument: structuredClone(canonical),
					conflicts: [{localPath: "", remotePath: "", reason: error.code}],
					coverage: {
						base: serializeCoverage(this._getAcceptedCoverage(canonicalId)),
						local: serializeCoverage(submittedSnapshotCoverage),
						// Freshly fetched canonical truth already contains any operation up to its revision,
						// so this candidate must never be transformed again.
						server: serializeCoverage(createCoverage({revision: canonical.revision, acceptedSequence: this._getOperationWatermark(canonicalId, canonical)})),
					},
				};
				this._conflicts.set(canonicalId, recovery);
				const conflict = new Error(`Character is being edited on another device.`);
				conflict.code = "CHARACTER_CONFLICT";
				conflict.recovery = structuredClone(recovery);
				throw conflict;
			}
			const isRulesVersionStale = error?.code === "RULES_VERSION_STALE";
			const isPolicyVersionStale = error?.code === "POLICY_VERSION_STALE";
			if (!isRulesVersionStale && !isPolicyVersionStale && error?.code !== "REVISION_CONFLICT") throw error;
			if (isRulesVersionStale) {
				const rulesRefresh = this._getRulesVersionAfterStaleRejection({
					error,
					previousRulesVersionId: submittedRulesVersionId,
				});
				if (!rulesRefresh.isChanged) throw error;
				submittedRulesVersionId = rulesRefresh.rulesVersionId;
			} else if (isPolicyVersionStale) {
				submittedRulesVersionId = this._getRulesVersionAfterStaleRejection({
					error,
					previousRulesVersionId: submittedRulesVersionId,
				}).rulesVersionId;
			}
			const canonical = await this._api.pGetCharacter({characterId: canonicalId});
			this._assertCharacterScope(canonical);
			this._assertActivityReplayAvailable({characterId: canonicalId, command});
			const rebaseBase = structuredClone(isRetryingPreparedPatch ? (effectiveSubmittedBase || accepted.data) : accepted.data);
			const rebaseLocal = structuredClone(isRetryingPreparedPatch ? submittedDesired : desired);
			if (isPolicyVersionStale) {
				stripCarryAuthority(rebaseBase);
				stripCarryAuthority(rebaseLocal);
			}
			const rebased = this._rebaseOwnerCandidate({
				base: rebaseBase,
				local: rebaseLocal,
				remote: canonical.data,
			});
			if (rebased.isConflict) {
				const recovery = {
					base: structuredClone(accepted.data),
					local: this._rebaseAuthoritativeCandidate({
						base: accepted.data,
						local: desired,
						remote: canonical.data,
						isPreserveLocalOnConflict: true,
					}).document,
					server: structuredClone(canonical.data),
					serverDocument: structuredClone(canonical),
					conflicts: rebased.conflicts,
					coverage: {
						base: serializeCoverage(this._getAcceptedCoverage(canonicalId)),
						local: serializeCoverage(submittedSnapshotCoverage),
						// The revision-conflict refetch already reflects the intervening operation.
						server: serializeCoverage(createCoverage({revision: canonical.revision, acceptedSequence: this._getOperationWatermark(canonicalId, canonical)})),
					},
				};
				this._conflicts.set(canonicalId, recovery);
				const conflict = new Error(`Character changed remotely on overlapping fields.`);
				conflict.name = "HubCharacterConflictError";
				conflict.code = "CHARACTER_CONFLICT";
				conflict.recovery = structuredClone(recovery);
				throw conflict;
			}
			if (isPolicyVersionStale) stripCarryAuthority(rebased.document);
			this._accepted.set(canonicalId, canonical);
			const rebasedPatches = withRootCarryWrite({
				patches: diffJson(canonical.data, rebased.document),
				document: rebased.document,
				base: canonical.data,
			});
			this._assertActivityReplayAvailable({characterId: canonicalId, command});
			const rebasedOutboundPatch = isPolicyVersionStale
				? (() => {
					const rebasedSnapshotCoverage = createCoverage({
						revision: canonical.revision,
						acceptedSequence: this._getOperationWatermark(canonicalId, canonical),
						appliedOperationLegIds: submittedSnapshotCoverage.appliedOperationLegIds,
					});
					command = this._replaceRecoveryCommandHead({
						characterId: canonicalId,
						command,
						submittedBase: canonical.data,
						submittedSnapshot: rebased.document,
						submittedBaseCoverage: this._getAcceptedCoverage(canonicalId),
						submittedSnapshotCoverage: rebasedSnapshotCoverage,
						rulesVersionId: submittedRulesVersionId,
						rotateKey: "patch",
						outboundPatch: {
							baseRevision: canonical.revision,
							patches: rebasedPatches,
						},
						isStripCarryAuthority: true,
					});
					commandKeys = command.commandKeys;
					submittedSnapshot = command.submittedSnapshot;
					submittedBase = command.submittedBase;
					submittedBaseCoverage = command.submittedBaseCoverage;
					submittedSnapshotCoverage = command.submittedSnapshotCoverage;
					return {
						baseRevision: command.outboundPatch.baseRevision,
						patches: structuredClone(command.outboundPatch.patches),
						idempotencyKey: command.commandKeys.patch,
					};
				})()
				: this._prepareRecoveryPatchCommand({
					characterId: canonicalId,
					command,
					baseRevision: canonical.revision,
					patches: rebasedPatches,
					isRotateKey: true,
					rulesVersionId: submittedRulesVersionId,
				});
			const leaseNxt = await this.pAcquireLease({characterId: canonicalId});
			this._assertActivityReplayAvailable({characterId: canonicalId, command});
			result = await this._api.pPatchCharacter({
				characterId: canonicalId,
				baseRevision: rebasedOutboundPatch.baseRevision,
				leaseEpoch: leaseNxt.epoch,
				patches: rebasedOutboundPatch.patches,
				activity: submittedActivity,
				rulesVersionId: submittedRulesVersionId,
				idempotencyKey: rebasedOutboundPatch.idempotencyKey,
			});
		}
		const acceptedAfterResponse = this._accepted.get(canonicalId);
		const committedCharacter = (
			acceptedAfterResponse
			&& Number.isInteger(acceptedAfterResponse.revision)
			&& Number.isInteger(result.character?.revision)
			&& acceptedAfterResponse.revision > result.character.revision
		)
			? acceptedAfterResponse
			: result.character;
		this._accepted.set(canonicalId, committedCharacter);
		this._settleLatestSubmittedToAccepted(canonicalId);
		return this._getData(committedCharacter);
	}

	async _pDrainRecoveryCommandQueue ({characterId, throughCommandKeys}) {
		let lastResult = null;
		while (true) {
			const entry = this._getRecoveryCommandQueueEntry(characterId);
			if (!entry?.queue.length) {
				const canonicalId = this._canonicalIds.get(characterId) || characterId;
				const accepted = this._accepted.get(canonicalId);
				return lastResult || (accepted ? this._getData(accepted) : null);
			}
			if (!entry.queue.some(command => this._areSameCommandKeys(command.commandKeys, throughCommandKeys))) {
				const canonicalId = this._canonicalIds.get(characterId) || characterId;
				const accepted = this._accepted.get(canonicalId);
				return lastResult || (accepted ? this._getData(accepted) : null);
			}
			const command = entry.queue[0];
			try {
				lastResult = await this._pExecuteUpsertCommand(command);
			} catch (error) {
				const currentEntry = this._getRecoveryCommandQueueEntry(characterId);
				const failedCommand = currentEntry?.queue?.[0] || command;
				const recoveryFailureOperation = this._getRecoveryFailureOperation(failedCommand);
				const queueNxt = (currentEntry?.queue || entry.queue).map((it, index) => index
					? it
					: {
						...it,
						state: error?.code === "CHARACTER_CONFLICT" ? "conflict" : "failed",
						...(this._isDefinitiveRecoveryFailure(error) ? {recoveryFailureCode: error.code} : {}),
						...(this._isDefinitiveRecoveryFailure(error) ? {recoveryFailureOperation} : {}),
					});
				if (error?.code === "CHARACTER_CONFLICT") {
					const canonicalId = this._canonicalIds.get(characterId) || characterId;
					const recovery = this._conflicts.get(canonicalId);
					const latest = queueNxt.at(-1);
					if (recovery && latest) {
						recovery.local = this._rebaseAuthoritativeCandidate({
							base: recovery.base,
							local: latest.submittedSnapshot,
							remote: recovery.server,
							isPreserveLocalOnConflict: true,
						}).document;
					}
				}
				try {
					this._persistRecoveryCommandQueue(characterId, {
						queue: queueNxt,
						isRequired: true,
					});
				} catch (storageError) {
					this._commitRecoveryCommandQueueInMemory({characterId, queue: queueNxt});
					throw storageError;
				}
				if (this._isDefinitiveRecoveryFailure(error)) {
					const blocked = this._getBlockedRecoveryError({
						characterId,
						queue: queueNxt,
						command: queueNxt[0],
					});
					// Keep the server's rejection (e.g. a content-policy report) so the sheet can name the fix.
					blocked.cause = error;
					throw blocked;
				}
				throw error;
			}

			const committedEntry = this._getRecoveryCommandQueueEntry(characterId);
			const committed = committedEntry?.queue[0];
			if (!committed || !this._areSameCommandKeys(committed.commandKeys, command.commandKeys)) {
				throw new Error(`Character recovery command queue changed during serialized commit.`);
			}
			const queueNxt = committedEntry.queue.slice(1);
			const isTargetCommitted = this._areSameCommandKeys(command.commandKeys, throughCommandKeys);
			try {
				this._persistRecoveryCommandQueue(characterId, {
					queue: queueNxt,
					isRequired: queueNxt.length > 0,
				});
			} catch (storageError) {
				const retryQueue = committedEntry.queue.map((it, index) => index ? it : {...it, state: "failed"});
				this._commitRecoveryCommandQueueInMemory({characterId, queue: retryQueue});
				throw storageError;
			}
			if (isTargetCommitted) return lastResult;
		}
	}

	pUpsert ({character, activity = null, isCreate = false}) {
		if (this._session?.signedIn) return this._pUpsertAfterSession({character, activity, isCreate});
		return this._pEnsureSession().then(() => this._pUpsertAfterSession({character, activity, isCreate}));
	}

	_pUpsertAfterSession ({character, activity = null, isCreate = false}) {
		try {
			this._assertCharacterEditable({characterId: character?.id});
		} catch (error) {
			return Promise.reject(error);
		}
		const saveBlock = this.getSaveBlock(character?.id);
		if (saveBlock) {
			const error = new Error(saveBlock.message || `Character saving is paused until reconciliation completes.`);
			error.code = saveBlock.code || "CHARACTER_RECONCILIATION_BLOCKED";
			error.saveBlock = saveBlock;
			if (saveBlock.recovery) error.recovery = structuredClone(saveBlock.recovery);
			return Promise.reject(error);
		}
		const requestedId = character.id;
		const canonicalAtCall = this._canonicalIds.get(requestedId) || requestedId;
		const submittedSnapshot = this._getSnapshotData(character);
		const submittedActivity = activity == null ? null : structuredClone(activity);
		const bookAtCall = this._getCoverageBook(canonicalAtCall);
		const submittedSnapshotCoverage = this._cloneTrackCoverage(bookAtCall.live);
		let queueEntry = this._getRecoveryCommandQueueEntry(requestedId);
		if (!queueEntry) {
			const queue = [];
			this._recoveryCommandQueues.set(canonicalAtCall, queue);
			queueEntry = {key: canonicalAtCall, queue};
		}
		const retryCommand = queueEntry.queue[0]?.state === "failed"
			&& this._isSameCommandPayload(queueEntry.queue[0], {snapshot: submittedSnapshot, activity: submittedActivity})
			? queueEntry.queue[0]
			: null;
		let command = retryCommand;
		if (!command) {
			const latestQueued = queueEntry.queue.at(-1);
			const recoveredBase = latestQueued ? null : this._recoveredBases.get(requestedId);
			const submittedBase = structuredClone(
				recoveredBase
				|| latestQueued?.submittedSnapshot
				|| (this._pendingWrites > 0 ? this._latestSubmitted.get(requestedId) : null)
				|| this._accepted.get(canonicalAtCall)?.data
				|| this._latestSubmitted.get(requestedId)
				|| null,
			);
			const submittedBaseCoverage = this._cloneTrackCoverage(
				recoveredBase ? bookAtCall.recoveredBase
					: latestQueued ? latestQueued.submittedSnapshotCoverage
						: (this._pendingWrites > 0 && this._latestSubmitted.get(requestedId)) ? bookAtCall.latestSubmitted
							: this._accepted.get(canonicalAtCall)?.data ? this._getAcceptedCoverage(canonicalAtCall)
								: bookAtCall.latestSubmitted,
			);
			command = {
				requestedId,
				submittedSnapshot,
				submittedActivity,
				activityReplayUntil: submittedActivity
					? this._fnNow() + this._activityReplayWindowMs
					: null,
				commandKeys: {create: crypto.randomUUID(), patch: crypto.randomUUID()},
				submittedRulesVersionId: this._fnGetRulesVersionId(),
				isExactRequestUnproven: false,
				outboundPatch: null,
				recoveryFailureCode: null,
				recoveryFailureOperation: null,
				submittedBase,
				submittedBaseCoverage,
				submittedSnapshotCoverage,
				state: "pending",
				intent: isCreate || submittedBase == null ? "create" : "patch",
			};
		}
		const queueNxt = command === retryCommand ? queueEntry.queue : [...queueEntry.queue, command];
		try {
			this._persistRecoveryCommandQueue(requestedId, {
				queue: queueNxt,
				isRequired: true,
			});
		} catch (error) {
			return Promise.reject(error);
		}
		this._recoveredBases.delete(requestedId);
		bookAtCall.recoveredBase = createCoverage();
		this._latestSubmitted.set(requestedId, structuredClone(submittedSnapshot));
		bookAtCall.latestSubmitted = this._cloneTrackCoverage(submittedSnapshotCoverage);
		this._pendingWrites++;
		const pResult = this._pRunMutation(() => this._pDrainRecoveryCommandQueue({
			characterId: requestedId,
			throughCommandKeys: command.commandKeys,
		}));
		return pResult
			.finally(() => this._pendingWrites--);
	}

	hasPendingWrites () {
		return this._pendingWrites > 0
			|| this._conflicts.size > 0
			|| this._failedWrites.size > 0
			|| this._operationConflicts.size > 0;
	}

	_clearFailedRecovery (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		this._failedWrites.delete(characterId);
		this._failedWrites.delete(canonicalId);
		this._recoveredBases.delete(characterId);
		this._recoveredBases.delete(canonicalId);
		this._persistRecoveryCommandQueue(canonicalId, {queue: [], isRequired: false});
		const book = this._getCoverageBook(canonicalId);
		book.failedWrite = createCoverage();
		book.recoveredBase = createCoverage();
	}

	getPendingRecovery (characterId) {
		try {
			const canonicalId = this._canonicalIds.get(characterId) || characterId;
			const record = this._getRecoveryStorageRecord(characterId, {isRequireOwner: !!this._session?.account?.id});
			if (!record) return null;
			const {key: recoveryKey, parsed} = record;
			let queue = null;
			if ([_RECOVERY_COMMAND_QUEUE_VERSION, _RECOVERY_COMMAND_QUEUE_COMPACT_LEGACY_VERSION].includes(parsed.queueVersion)) {
				queue = this._hydrateCompactRecoveryQueue({characterId: canonicalId, parsed});
			} else if (parsed.queueVersion === _RECOVERY_COMMAND_QUEUE_LEGACY_VERSION) {
				if (!Array.isArray(parsed.commands)
					|| !parsed.commands.length
					|| parsed.commands.some(command => !command?.snapshot || !command?.commandKeys?.create || !command?.commandKeys?.patch)) return null;
				queue = parsed.commands.map(command => this._hydrateRecoveryCommand({characterId: canonicalId, raw: command}));
			}
			if (queue?.length) {
				if (queue[0].state === "pending") queue[0].state = "failed";
				this._recoveryCommandQueues.set(canonicalId, queue);
				if (Number.isInteger(parsed.version)) this._recoveryVersions.set(recoveryKey, parsed.version);
				const latest = queue.at(-1);
				const book = this._getCoverageBook(canonicalId);
				book.failedWrite = this._cloneTrackCoverage(latest.submittedSnapshotCoverage);
				this._failedWrites.set(canonicalId, {...structuredClone(latest.submittedSnapshot), id: canonicalId});
				const blocked = queue.find(command => this._isRecoveryResolutionRequired(command));
				if (blocked) {
					try {
						this._persistRecoveryCommandQueue(canonicalId, {queue, isRequired: true});
					} catch {
						// Keep the readable original blob and install the in-memory recovery choice.
					}
					const persistedQueue = this._getRecoveryCommandQueueEntry(canonicalId)?.queue || queue;
					this._getBlockedRecoveryError({characterId: canonicalId, queue: persistedQueue, command: blocked});
				}
				this._clearObsoleteCharacterAliasState(canonicalId);
				return structuredClone(latest.submittedSnapshot);
			}
			if (parsed.snapshot) {
				const book = this._getCoverageBook(canonicalId);
				// A blob written before coverage metadata existed cannot prove which operations it already
				// reflects. It is still honoured as a draft, but its unknown coverage forces a resync rather than
				// a guess in either direction.
				const isCoverageKnown = [1, COVERAGE_VERSION].includes(parsed.coverageVersion) && !!parsed.coverage;
				book.recoveredBase = isCoverageKnown ? deserializeCoverage(parsed.coverage.base) : createCoverage();
				book.failedWrite = isCoverageKnown ? deserializeCoverage(parsed.coverage.snapshot) : createCoverage();
				if (parsed.base) {
					this._recoveredBases.set(canonicalId, parsed.base);
				}
				if (parsed.commandKeys) {
					const command = this._hydrateRecoveryCommand({
						characterId: canonicalId,
						raw: {
							base: parsed.base ?? null,
							snapshot: parsed.snapshot,
							activity: parsed.activity ?? null,
							commandKeys: parsed.commandKeys,
							state: "failed",
							coverageVersion: parsed.coverageVersion,
							coverage: parsed.coverage,
						},
					});
					this._recoveryCommandQueues.set(canonicalId, [command]);
					if (this._isRecoveryResolutionRequired(command)) {
						this._getBlockedRecoveryError({characterId: canonicalId, queue: [command], command});
					}
				}
				this._failedWrites.set(canonicalId, {...structuredClone(parsed.snapshot), id: canonicalId});
				this._clearObsoleteCharacterAliasState(canonicalId);
				return structuredClone(parsed.snapshot);
			}
			return parsed.character || parsed;
		} catch {
			return null;
		}
	}

	getConflictRecovery (characterId) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const recovery = this._conflicts.get(canonicalId);
		return recovery ? structuredClone(recovery) : null;
	}

	clearRetryableLeaseConflict ({characterId}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		const recovery = this._conflicts.get(canonicalId);
		const reasons = recovery?.conflicts?.map(conflict => conflict?.reason).filter(Boolean) || [];
		if (!reasons.length || reasons.some(reason => !["LEASE_HELD", "LEASE_FENCED", "LEASE_EXPIRED"].includes(reason))) return false;
		this._conflicts.delete(canonicalId);
		return true;
	}

	async pResolveUnprovableRecovery ({characterId, fnAdoptLive = null, fnDiscardLive = null}) {
		let canonicalId = this._canonicalIds.get(characterId) || characterId;
		return this._pRunMutation(async () => {
			let queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
			if (!queueEntry?.queue.some(command => this._isRecoveryResolutionRequired(command))) return null;
			const firstCommand = queueEntry.queue[0];
			const isMissingServerPatchRecovery = this._isMissingServerPatchRecoveryCommand(firstCommand);
			await this._pEnsureSession();
			let serverDocument = null;
			try {
				serverDocument = await this._api.pGetCharacter({characterId: canonicalId});
			} catch (error) {
				if (error?.code !== "CHARACTER_NOT_FOUND") throw error;
				if (!isMissingServerPatchRecovery && firstCommand?.intent === "create") {
					const accountId = this._session?.account?.id;
					const characters = await this._api.pListCharacters({campaignId: this._campaignId});
					const matching = characters.find(character => (
						character.ownerAccountId === accountId
						&& character.clientImportId === firstCommand.requestedId
					));
					if (matching) {
						this._migrateCharacterIdentity({
							fromId: firstCommand.requestedId,
							toId: matching.id,
						});
						canonicalId = matching.id;
						queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
						serverDocument = matching;
					}
				} else if (!isMissingServerPatchRecovery) {
					throw error;
				}
			}
			if (!serverDocument) {
				const stagedQueue = this._stageRecoveryCommandQueue({
					characterId: canonicalId,
					queue: [],
					isRequired: true,
				});
				try {
					if (fnDiscardLive && fnDiscardLive({characterId: canonicalId}) === false) {
						this._rollbackStagedRecoveryCommandQueue(stagedQueue);
						return null;
					}
				} catch (error) {
					this._rollbackStagedRecoveryCommandQueue(stagedQueue);
					throw error;
				}
				this._commitStagedRecoveryCommandQueue(stagedQueue);
				this._conflicts.delete(characterId);
				this._conflicts.delete(canonicalId);
				this._clearSaveBlock(characterId);
				this._clearSaveBlock(canonicalId);
				if (isMissingServerPatchRecovery) {
					for (const id of new Set([characterId, canonicalId])) {
						this._accepted.delete(id);
						this._leases.delete(id);
						this._latestSubmitted.delete(id);
						this.clearRealtimeReconciliation({characterId: id});
					}
					for (const [aliasId, targetId] of this._canonicalIds) {
						if (aliasId === characterId || aliasId === canonicalId || targetId === canonicalId) {
							this._canonicalIds.delete(aliasId);
						}
					}
				}
				this._recoveryOnlyIds.delete(characterId);
				this._recoveryOnlyIds.delete(canonicalId);
				return fnDiscardLive
					? null
					: {
						status: isMissingServerPatchRecovery ? "discarded_missing_patch" : "discarded_create",
						characterId: canonicalId,
					};
			}
			this._assertCharacterScope(serverDocument);
			const stagedQueue = this._stageRecoveryCommandQueue({
				characterId: canonicalId,
				queue: [],
				isRequired: true,
			});
			const serverData = this._getData(serverDocument);
			try {
				if (fnAdoptLive && fnAdoptLive(structuredClone(serverData)) === false) {
					this._rollbackStagedRecoveryCommandQueue(stagedQueue);
					return null;
				}
			} catch (error) {
				this._rollbackStagedRecoveryCommandQueue(stagedQueue);
				throw error;
			}
			this._commitStagedRecoveryCommandQueue(stagedQueue);
			this._conflicts.delete(canonicalId);
			this._clearSaveBlock(canonicalId);
			const serverCoverage = this._getAcceptedCoverage(canonicalId);
			serverCoverage.revision = serverDocument.revision;
			const acceptedSequence = this._getOperationWatermark(canonicalId, serverDocument);
			if (Number.isInteger(acceptedSequence)) serverCoverage.acceptedSequence = acceptedSequence;
			this._adoptServerConflictResolution({
				canonicalId,
				recovery: {
					serverDocument,
					coverage: {server: serializeCoverage(serverCoverage)},
				},
			});
			return fnAdoptLive ? null : serverData;
		});
	}

	async pResolveConflict ({characterId, choice, fnAdoptLive = null}) {
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (choice === "server") {
			return this._pRunMutation(async () => {
				const recovery = this._conflicts.get(canonicalId);
				if (!recovery) return null;
				const queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
				const stagedQueue = this._stageRecoveryCommandQueue({
					characterId: canonicalId,
					queue: [],
					isRequired: !!queueEntry?.queue.length,
				});
				const serverData = this._getData(recovery.serverDocument);
				try {
					if (fnAdoptLive && fnAdoptLive(structuredClone(serverData)) === false) {
						this._rollbackStagedRecoveryCommandQueue(stagedQueue);
						return null;
					}
				} catch (error) {
					this._rollbackStagedRecoveryCommandQueue(stagedQueue);
					throw error;
				}
				this._commitStagedRecoveryCommandQueue(stagedQueue);
				this._conflicts.delete(canonicalId);
				this._adoptServerConflictResolution({canonicalId, recovery});
				return fnAdoptLive ? null : serverData;
			});
		}
		if (choice !== "local") throw new TypeError(`Conflict choice must be "local" or "server".`);
		return this._pRunMutation(async () => {
			const recovery = this._conflicts.get(canonicalId);
			if (!recovery) return null;
			const queueEntry = this._getRecoveryCommandQueueEntry(canonicalId);
			await this.pAcquireLease({characterId: canonicalId, isTakeover: true});
			const serverCoverage = this._getAcceptedCoverage(canonicalId);
			serverCoverage.revision = recovery.serverDocument.revision;
			const serverSequence = this._getOperationWatermark(canonicalId, recovery.serverDocument);
			if (Number.isInteger(serverSequence)) serverCoverage.acceptedSequence = serverSequence;
			const localSnapshot = structuredClone(recovery.local);
			let previousSnapshot = structuredClone(recovery.serverDocument.data);
			let previousCoverage = this._cloneTrackCoverage(serverCoverage);
			const queueNxt = queueEntry?.queue.length
				? queueEntry.queue.map((command, index, queue) => {
					const commandLocal = index === queue.length - 1 ? localSnapshot : command.submittedSnapshot;
					const submittedSnapshot = this._rebaseAuthoritativeCandidate({
						base: command.submittedBase,
						local: commandLocal,
						remote: previousSnapshot,
						isPreserveLocalOnConflict: true,
					}).document;
					const submittedSnapshotCoverage = this._cloneTrackCoverage(command.submittedSnapshotCoverage);
					submittedSnapshotCoverage.revision = recovery.serverDocument.revision;
					if (Number.isInteger(serverSequence)) submittedSnapshotCoverage.acceptedSequence = serverSequence;
					const next = {
						...command,
						requestedId: canonicalId,
						commandKeys: {...command.commandKeys, patch: crypto.randomUUID()},
						outboundPatch: null,
						submittedBase: structuredClone(previousSnapshot),
						submittedBaseCoverage: this._cloneTrackCoverage(previousCoverage),
						submittedSnapshot,
						submittedSnapshotCoverage,
						state: "pending",
						intent: "patch",
					};
					previousSnapshot = structuredClone(submittedSnapshot);
					previousCoverage = this._cloneTrackCoverage(submittedSnapshotCoverage);
					return next;
				})
				: [{
					requestedId: canonicalId,
					submittedSnapshot: localSnapshot,
					submittedActivity: null,
					commandKeys: {create: crypto.randomUUID(), patch: crypto.randomUUID()},
					submittedRulesVersionId: this._fnGetRulesVersionId(),
					isExactRequestUnproven: false,
					outboundPatch: null,
					submittedBase: structuredClone(recovery.serverDocument.data),
					submittedBaseCoverage: serverCoverage,
					submittedSnapshotCoverage: this._getConflictCoverage(recovery, "local"),
					state: "pending",
					intent: "patch",
				}];
			const last = queueNxt.at(-1);
			this._persistRecoveryCommandQueue(canonicalId, {
				queue: queueNxt,
				isRequired: true,
			});
			this._conflicts.delete(canonicalId);
			this._accepted.set(canonicalId, recovery.serverDocument);
			this._syncCoverageToAccepted(canonicalId);
			const resolved = await this._pDrainRecoveryCommandQueue({
				characterId: canonicalId,
				throughCommandKeys: last.commandKeys,
			});
			if (fnAdoptLive && resolved) {
				if (fnAdoptLive(structuredClone(resolved)) === false) return null;
				return null;
			}
			return resolved;
		});
	}

	_adoptServerConflictResolution ({canonicalId, recovery}) {
		const serverDocument = structuredClone(recovery.serverDocument);
		this._accepted.set(canonicalId, serverDocument);
		this._latestSubmitted.set(canonicalId, structuredClone(serverDocument.data));
		this._recoveredBases.delete(canonicalId);
		const book = this._getCoverageBook(canonicalId);
		const coverage = recovery.coverage?.server
			? deserializeCoverage(recovery.coverage.server)
			: createCoverage();
		coverage.revision = serverDocument.revision;
		const acceptedSequence = this._getOperationWatermark(canonicalId, serverDocument);
		if (Number.isInteger(acceptedSequence)) {
			coverage.acceptedSequence = Math.max(coverage.acceptedSequence || 0, acceptedSequence);
		}
		book.acceptedOperationLegIds = coverage.appliedOperationLegIds.clone();
		book.live = this._cloneTrackCoverage(coverage);
		book.latestSubmitted = this._cloneTrackCoverage(coverage);
		book.recoveredBase = createCoverage();
		book.failedWrite = createCoverage();
	}

	async pDelete ({characterId}) {
		await this._pEnsureSession();
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		this._assertCharacterEditable({characterId: canonicalId});
		await this._api.pArchiveCharacter({characterId: canonicalId, idempotencyKey: crypto.randomUUID()});
		this._accepted.delete(canonicalId);
		this._access.delete(canonicalId);
		this._leases.delete(canonicalId);
		return true;
	}

	async pReleaseLease ({characterId}) {
		await this._pEnsureSession();
		const canonicalId = this._canonicalIds.get(characterId) || characterId;
		if (this.isCharacterReadOnly({characterId: canonicalId})) return {released: false};
		const lease = this._leases.get(canonicalId);
		if (!lease) return {released: false};
		const result = await this._api.pReleaseCharacterLease({
			characterId: canonicalId,
			leaseEpoch: lease.epoch,
			expiresAt: lease.expiresAt,
		});
		const currentLease = this._leases.get(canonicalId);
		if (
			currentLease?.epoch === lease.epoch
			&& currentLease?.expiresAt === lease.expiresAt
		) this._leases.delete(canonicalId);
		return result;
	}

	async pDeleteMany ({characterIds}) {
		let count = 0;
		const deletedCharacterIds = [];
		try {
			for (const characterId of characterIds) {
				if (!await this.pDelete({characterId})) continue;
				deletedCharacterIds.push(characterId);
				count++;
			}
		} catch (error) {
			error.deletedCharacterIds = deletedCharacterIds;
			throw error;
		}
		return count;
	}
}
