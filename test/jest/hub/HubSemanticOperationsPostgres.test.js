import crypto from "node:crypto";
import {EventEmitter} from "node:events";
import pg from "pg";

import {HubStoreError} from "../../../server/src/hub-store-error.js";
import {pCheckPeerSourceCostsCampaignReadiness} from "../../../server/src/peer-source-cost-rollout.js";
import {PostgresHubStore} from "../../../server/src/postgres-hub-store.js";
import {createSemanticOperationRegistry} from "../../../server/src/semantic-operation-registry.js";
import {hasSourceCostBindingChanged} from "../../../js/hub/hub-source-costs.js";
import {HubRealtime} from "../../../server/src/realtime.js";

const {Pool} = pg;

const describePostgres = process.env.HUB_TEST_POSTGRES_URL ? describe : describe.skip;

class RealtimeTestSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	closed = [];
	send (message) { this.sent.push(JSON.parse(message)); }
	close (code, reason) {
		this.closed.push({code, reason});
		this.readyState = 3;
		this.emit("close", {code, reason});
	}
}

function getIdempotency (key, request) {
	return {
		key,
		requestHash: crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex"),
	};
}

function getCharacterData ({name, hpCurrent = 5, features = []}) {
	return {
		name,
		abilities: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
		abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
		hp: {current: hpCurrent, max: 20, temp: 0},
		classes: [],
		features,
		spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {}},
		inventory: [],
	};
}

// Curated effect groups rebuild Sheet modifiers, which re-derive a cached maximum from class levels.
const DERIVED_HP_DATA = {classes: [{name: "Fighter", source: "PHB", level: 1}], hp: {current: 5, max: 10, temp: 0}};

function getTestRegistry () {
	return createSemanticOperationRegistry({
		templates: [{
			sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
			effectTemplateId: "ability.steadying-word.heal",
			cost: "none",
			display: {label: "Steadying Word"},
			normalizeChoice: choice => {
				if (
					!choice
					|| typeof choice !== "object"
					|| Array.isArray(choice)
					|| Object.keys(choice).some(key => key !== "amount")
					|| !Number.isInteger(choice.amount)
					|| choice.amount < 1
					|| choice.amount > 10
				) {
					throw new HubStoreError("SOURCE_OR_TARGET_UNAVAILABLE", `Source or target is unavailable.`, {status: 404});
				}
				return {amount: choice.amount};
			},
			deriveOperation: ({choice}) => ({kind: "hp.heal", arguments: {amount: choice.amount}}),
		}],
	});
}

describePostgres("Campaign Hub semantic operations (real PostgreSQL)", () => {
	let pool;
	let store;
	let dm;
	let coDm;
	let coDmSession;
	let coDmMembership;
	let sourceOwner;
	let spectator;
	let targetOwner;
	let dmSession;
	let sourceSession;
	let spectatorSession;
	let targetSession;
	let campaign;
	let sourceMembership;
	let sourceCharacter;
	let targetCharacter;
	const INTERLEAVING_TOTAL_BUDGET_MS = 4_500;
	const INTERLEAVING_WORK_BUDGET_MS = 2_800;
	const INTERLEAVING_SETTLE_BUDGET_MS = 3_400;
	const INTERLEAVING_ARCHIVE_BUDGET_MS = 3_900;
	const INTERLEAVING_ARCHIVE_SETTLE_BUDGET_MS = 4_250;
	const INTERLEAVING_CONNECTION_TIMEOUT_MS = 350;
	const INTERLEAVING_STATEMENT_TIMEOUT_MS = 500;

	function pAwaitBeforeDeadline (promise, deadline, label) {
		const remainingMs = deadline - Date.now();
		if (remainingMs <= 0) return Promise.reject(new Error(`Timed out waiting for ${label}.`));
		let timeout;
		return Promise.race([
			promise,
			new Promise((_, reject) => {
				timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${label}.`)), remainingMs);
			}),
		]).finally(() => clearTimeout(timeout));
	}

	function pRunBeforeDeadline (fn, deadline, label) {
		if (deadline - Date.now() <= 0) return Promise.reject(new Error(`Timed out before starting ${label}.`));
		let task;
		try {
			task = fn();
		} catch (error) {
			return Promise.reject(error);
		}
		return pAwaitBeforeDeadline(task, deadline, label);
	}

	function pCreateGate () {
		let resolve;
		const promise = new Promise(resolvePromise => { resolve = resolvePromise; });
		return {promise, resolve: value => resolve(value)};
	}

	function pCreateOwnedPoolProxy (originalPool, {
		onQuery = (client, args, pQuery) => pQuery(),
		onCampaignAllocated = () => {},
		onClientError = () => {},
		onPoolError = () => {},
	} = {}) {
		const clients = new Set();
		const clientErrorListeners = new Map();
		const pendingAcquisitions = new Set();
		const closeError = new Error("Named-modifier PostgreSQL test scope is closing.");
		let isClosed = false;
		let queryHandler = onQuery;
		const fnOnPoolError = (error, client) => onPoolError(error, client);
		originalPool.on("error", fnOnPoolError);
		const releaseClient = (client, error) => {
			if (!clients.has(client)) return false;
			const fnOnError = clientErrorListeners.get(client);
			if (fnOnError) {
				client.removeListener("error", fnOnError);
				clientErrorListeners.delete(client);
			}
			client.release(error);
			clients.delete(client);
			return true;
		};
		const connect = async () => {
			if (isClosed) throw closeError;
			const acquisition = (async () => {
				const client = await originalPool.connect();
				if (isClosed) {
					client.release(closeError);
					throw closeError;
				}
				clients.add(client);
				const fnOnError = error => {
					onClientError(error, client);
					try {
						releaseClient(client, error);
					} catch {
						// pg-pool removes clients that emitted an error before this cleanup runs.
					}
				};
				clientErrorListeners.set(client, fnOnError);
				client.on("error", fnOnError);
				return {
					query: (...args) => {
						if (isClosed) return Promise.reject(closeError);
						const pQuery = async () => {
							if (isClosed) throw closeError;
							let result;
							try {
								result = await client.query(...args);
							} catch (error) {
								if (isClosed) throw closeError;
								throw error;
							}
							const sql = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
							if (sql.includes("INSERT INTO hub.campaigns") && result.rows?.[0]?.id) {
								onCampaignAllocated(result.rows[0].id);
							}
							return result;
						};
						return queryHandler(client, args, pQuery);
					},
					get processID () { return client.processID; },
					release: error => releaseClient(client, error),
				};
			})();
			pendingAcquisitions.add(acquisition);
			try {
				return await acquisition;
			} finally {
				pendingAcquisitions.delete(acquisition);
			}
		};
		return {
			pool: {
				on (event, listener) {
					originalPool.on(event, listener);
					return this;
				},
				once (event, listener) {
					originalPool.once(event, listener);
					return this;
				},
				removeListener (event, listener) {
					originalPool.removeListener(event, listener);
					return this;
				},
				off (event, listener) {
					originalPool.off(event, listener);
					return this;
				},
				connect,
				query: async (...args) => {
					const client = await connect();
					let queryError;
					try {
						return await client.query(...args);
					} catch (error) {
						queryError = error;
						throw error;
					} finally {
						client.release(queryError);
					}
				},
			},
			close: () => {
				if (isClosed) return;
				isClosed = true;
				for (const client of [...clients]) {
					try {
						releaseClient(client, closeError);
					} catch {
						// pg-pool removes clients that emitted an error before this cleanup runs.
					}
				}
				originalPool.removeListener("error", fnOnPoolError);
			},
			pWaitForAcquisitions: async deadline => {
				while (pendingAcquisitions.size) {
					await pAwaitBeforeDeadline(Promise.allSettled([...pendingAcquisitions]), deadline, "owned PostgreSQL client acquisition");
				}
			},
			get closeError () { return closeError; },
			get pendingAcquisitionCount () { return pendingAcquisitions.size; },
			get ownedClientCount () { return clients.size; },
			setQueryHandler (handler) {
				queryHandler = handler || onQuery;
			},
			get isClosed () { return isClosed; },
		};
	}

	async function pCreateAccountWithSession (label) {
		const nonce = crypto.randomUUID();
		const account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: `${label}-${nonce}`,
			displayName: label,
		});
		const session = await store.pCreateSession({
			accountId: account.id,
			tokenHash: crypto.randomBytes(32).toString("hex"),
			expiresAt: new Date(Date.now() + 60_000),
		});
		return {account, session};
	}

	async function pJoinCampaign ({account, role = "player", campaignId = campaign.id}) {
		const tokenHash = crypto.randomBytes(32).toString("hex");
		await store.pCreateInvite({
			accountId: dm.id,
			campaignId,
			role,
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		return (await store.pRedeemInvite({
			accountId: account.id,
			tokenHash,
			idempotencyKey: crypto.randomUUID(),
		})).membership;
	}

	async function pCreateNamedModifierRealtimeFixture (name, {isIncludeCarry = false, onCampaignAllocated = () => {}} = {}) {
		const nextCampaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `${name} ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		onCampaignAllocated(nextCampaign.id);
		const membership = await pJoinCampaign({account: coDm, role: "co_dm", campaignId: nextCampaign.id});
		await pJoinCampaign({account: sourceOwner, campaignId: nextCampaign.id});
		await pJoinCampaign({account: targetOwner, campaignId: nextCampaign.id});
		const data = {...getCharacterData({name: `${name} target`}), namedModifiers: []};
		if (isIncludeCarry) {
			data.carry = {schemaVersion: 1, basis: {kind: "campaign", rulesVersionId: null, brewBundleHash: null, settingsDigest: ""}};
		}
		const character = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: nextCampaign.id,
			data,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		return {campaign: nextCampaign, membership, character};
	}

	async function pWithNamedModifierRealtimeFixture (name, {isIncludeCarry = false, maxPoolClients = 8} = {}, pRun) {
		const startedAt = Date.now();
		const workDeadline = startedAt + INTERLEAVING_WORK_BUDGET_MS;
		const settleDeadline = startedAt + INTERLEAVING_SETTLE_BUDGET_MS;
		const archiveDeadline = startedAt + INTERLEAVING_ARCHIVE_BUDGET_MS;
		const archiveSettleDeadline = startedAt + INTERLEAVING_ARCHIVE_SETTLE_BUDGET_MS;
		const shutdownDeadline = startedAt + INTERLEAVING_TOTAL_BUDGET_MS;
		const previousStore = store;
		const previousCoDmSession = coDmSession;
		let testPool;
		let testStore;
		let ownedPool;
		let archivePool;
		let campaignId;
		let workTask;
		let workOutcome;
		let failure = null;
		const cleanupFailures = [];
		const releaseGates = new Set();
		const ownedTasks = [];
		const expectedCloseTaskErrors = new Map();
		const nativeErrors = [];
		const nativeErrorExpectations = [];
		const cleanupStatus = {
			ownedTasksSettled: false,
			pendingAcquisitions: null,
			ownedClients: null,
			archiveAttempted: false,
			archiveCompleted: false,
			archiveCancelled: false,
			archiveSettled: false,
			archiveSkipped: false,
			poolEndAttempted: false,
			poolEndCompleted: false,
			unexpectedNativeErrors: [],
			unobservedNativeErrorExpectations: [],
		};
		const recordNativeError = (channel, error, client) => {
			const processId = client?.processID ?? null;
			const prior = nativeErrors.find(record => record.error === error);
			if (prior) {
				prior.client ||= client || null;
				prior.processId ??= processId;
				return prior;
			}
			const record = {channel, error, client: client || null, processId, expected: false};
			const expectedIndex = nativeErrorExpectations.findIndex(expectation => !expectation.record && expectation.channel === channel && expectation.processId === processId);
			if (expectedIndex >= 0) {
				const [expectation] = nativeErrorExpectations.splice(expectedIndex, 1);
				record.expected = true;
				expectation.record = record;
				expectation.gate.resolve(record);
			} else {
				cleanupStatus.unexpectedNativeErrors.push(record);
			}
			nativeErrors.push(record);
			return record;
		};
		const scope = {
			store: null,
			pool: null,
			closeError: null,
			cleanupStatus,
			coDmSession: null,
			workDeadline,
			trackTask (name, fn) {
				const task = Promise.resolve().then(fn).then(
					value => ({name, status: "fulfilled", value}),
					error => ({name, status: "rejected", error}),
				);
				ownedTasks.push(task);
				return task;
			},
			assertOpen () {
				if (ownedPool?.isClosed) throw new Error("Named-modifier PostgreSQL test scope has closed.");
			},
			get isClosed () { return Boolean(ownedPool?.isClosed); },
			get pendingAcquisitionCount () { return ownedPool?.pendingAcquisitionCount ?? 0; },
			get ownedClientCount () { return ownedPool?.ownedClientCount ?? 0; },
			nativeErrors,
			expectNativeError (channel, processId) {
				const expectation = {channel, processId, record: null, gate: pCreateGate()};
				nativeErrorExpectations.push(expectation);
				return expectation.gate.promise;
			},
			expectCloseTaskRejection (task, error) {
				expectedCloseTaskErrors.set(task, error);
			},
			recordNativeError,
			waitForStage (promise, label) {
				return pAwaitBeforeDeadline(promise, workDeadline, label);
			},
			registerGate (fnRelease) {
				releaseGates.add(fnRelease);
			},
			setQueryHandler (handler) {
				ownedPool?.setQueryHandler(handler);
			},
		};
		try {
			testPool = new Pool({
				connectionString: process.env.HUB_TEST_POSTGRES_URL,
				ssl: false,
				max: maxPoolClients,
				connectionTimeoutMillis: INTERLEAVING_CONNECTION_TIMEOUT_MS,
				statement_timeout: INTERLEAVING_STATEMENT_TIMEOUT_MS,
			});
			ownedPool = pCreateOwnedPoolProxy(testPool, {
				onCampaignAllocated: id => { campaignId = id; },
				onClientError: (error, client) => recordNativeError("client", error, client),
				onPoolError: (error, client) => recordNativeError("pool", error, client),
			});
			scope.closeError = ownedPool.closeError;
			testStore = new PostgresHubStore({
				pool: ownedPool.pool,
				semanticOperationRegistry: getTestRegistry(),
				fnOnPoolError: (error, client) => recordNativeError("pool", error, client),
			});
			scope.store = testStore;
			scope.pool = ownedPool.pool;
			store = testStore;
			workTask = (async () => {
				coDmSession = await testStore.pCreateSession({
					accountId: coDm.id,
					tokenHash: crypto.randomBytes(32).toString("hex"),
					expiresAt: new Date(Date.now() + 60_000),
				});
				const fixture = await pCreateNamedModifierRealtimeFixture(name, {
					isIncludeCarry,
					onCampaignAllocated: id => { campaignId = id; },
				});
				scope.coDmSession = coDmSession;
				return pRun({fixture, scope, store: testStore, pool: ownedPool.pool, coDmSession});
			})().then(
				value => ({status: "fulfilled", value}),
				error => ({status: "rejected", error}),
			);
			workOutcome = await pAwaitBeforeDeadline(workTask, workDeadline, "named-modifier interleaving work");
			if (workOutcome.status === "rejected") throw workOutcome.error;
		} catch (error) {
			failure = error;
		} finally {
			for (const fnRelease of [...releaseGates]) fnRelease();
			ownedPool?.close();
			try {
				if (workTask && !workOutcome) {
					try {
						workOutcome = await pAwaitBeforeDeadline(workTask, settleDeadline, "owned interleaving task settlement");
					} catch (error) {
						cleanupFailures.push(error);
						workOutcome = await pAwaitBeforeDeadline(workTask, archiveDeadline, "cancelled interleaving task settlement");
					}
				}
				if (workOutcome?.status === "rejected" && workOutcome.error !== failure) cleanupFailures.push(workOutcome.error);
			} catch (error) {
				cleanupFailures.push(error);
			}
			const processOwnedTaskOutcomes = outcomes => {
				cleanupStatus.ownedTasksSettled = true;
				for (const [index, outcome] of outcomes.entries()) {
					const task = ownedTasks[index];
					const expectedError = expectedCloseTaskErrors.get(task);
					if (expectedError) {
						expectedCloseTaskErrors.delete(task);
						if (outcome.status !== "rejected" || outcome.error !== expectedError) {
							cleanupFailures.push(new Error("Owned acquisition did not reject with its registered close error.", {cause: outcome.error || failure}));
						}
						continue;
					}
					if (outcome.status === "rejected" && outcome.error !== failure) cleanupFailures.push(outcome.error);
				}
			};
			try {
				const outcomes = await pAwaitBeforeDeadline(Promise.all(ownedTasks), settleDeadline, "owned child task settlement");
				processOwnedTaskOutcomes(outcomes);
			} catch (error) {
				cleanupFailures.push(error);
				try {
					const outcomes = await pAwaitBeforeDeadline(Promise.all(ownedTasks), archiveDeadline, "cancelled owned child task settlement");
					processOwnedTaskOutcomes(outcomes);
				} catch (settleError) {
					cleanupFailures.push(settleError);
				}
			}
			try {
				if (ownedPool) await ownedPool.pWaitForAcquisitions(settleDeadline);
			} catch (error) {
				cleanupFailures.push(error);
				try {
					await ownedPool.pWaitForAcquisitions(archiveDeadline);
				} catch (settleError) {
					cleanupFailures.push(settleError);
				}
			}
			cleanupStatus.pendingAcquisitions = ownedPool?.pendingAcquisitionCount ?? 0;
			cleanupStatus.ownedClients = ownedPool?.ownedClientCount ?? 0;
			const canArchive = Boolean(
				campaignId
				&& testStore
				&& workOutcome
				&& cleanupStatus.ownedTasksSettled
				&& cleanupStatus.pendingAcquisitions === 0
				&& cleanupStatus.ownedClients === 0,
			);
			if (campaignId && testStore && !canArchive) {
				cleanupStatus.archiveSkipped = true;
				cleanupFailures.push(new Error("Owned campaign archival was skipped because fixture work did not settle cleanly."));
			}
			if (canArchive) {
				archivePool = pCreateOwnedPoolProxy(testPool, {
					onClientError: (error, client) => recordNativeError("client", error, client),
					onPoolError: (error, client) => recordNativeError("pool", error, client),
				});
				testStore._pool = archivePool.pool;
				let archiveTask;
				try {
					const outcome = await pRunBeforeDeadline(() => {
						cleanupStatus.archiveAttempted = true;
						archiveTask = Promise.resolve().then(() => testStore.pArchiveCampaign({
							accountId: dm.id,
							campaignId,
							idempotencyKey: crypto.randomUUID(),
						})).then(
							value => ({status: "fulfilled", value}),
							error => ({status: "rejected", error}),
						);
						return archiveTask;
					}, archiveDeadline, "owned campaign archival");
					cleanupStatus.archiveSettled = true;
					if (outcome.status === "rejected") cleanupFailures.push(outcome.error);
					else cleanupStatus.archiveCompleted = true;
				} catch (error) {
					cleanupFailures.push(error);
					archivePool.close();
					if (archiveTask) {
						cleanupStatus.archiveCancelled = true;
						try {
							const outcome = await pAwaitBeforeDeadline(archiveTask, archiveSettleDeadline, "cancelled owned campaign archival settlement");
							cleanupStatus.archiveSettled = true;
							if (outcome.status === "rejected" && outcome.error !== error) cleanupFailures.push(outcome.error);
						} catch (settleError) {
							cleanupFailures.push(settleError);
						}
					}
				}
				archivePool.close();
				try {
					await archivePool.pWaitForAcquisitions(archiveSettleDeadline);
				} catch (error) {
					cleanupFailures.push(error);
				}
				if (archivePool.pendingAcquisitionCount || archivePool.ownedClientCount) {
					cleanupFailures.push(new Error("Owned archival left pending acquisitions or checked-out clients."));
				}
			}
			cleanupStatus.pendingAcquisitions = (ownedPool?.pendingAcquisitionCount ?? 0) + (archivePool?.pendingAcquisitionCount ?? 0);
			cleanupStatus.ownedClients = (ownedPool?.ownedClientCount ?? 0) + (archivePool?.ownedClientCount ?? 0);
			try {
				if (testPool) {
					cleanupStatus.poolEndAttempted = true;
					const endTask = testPool.end();
					await pAwaitBeforeDeadline(endTask, shutdownDeadline, "owned PostgreSQL pool shutdown");
					cleanupStatus.poolEndCompleted = true;
				}
			} catch (error) {
				cleanupFailures.push(error);
			} finally {
				store = previousStore;
				coDmSession = previousCoDmSession;
			}
			cleanupStatus.pendingAcquisitions = (ownedPool?.pendingAcquisitionCount ?? 0) + (archivePool?.pendingAcquisitionCount ?? 0);
			cleanupStatus.ownedClients = (ownedPool?.ownedClientCount ?? 0) + (archivePool?.ownedClientCount ?? 0);
			for (const expected of nativeErrorExpectations) {
				cleanupStatus.unobservedNativeErrorExpectations.push({channel: expected.channel, processId: expected.processId});
			}
			if (cleanupStatus.unexpectedNativeErrors.length) {
				cleanupFailures.push(new AggregateError(
					cleanupStatus.unexpectedNativeErrors.map(record => record.error),
					"Unexpected native PostgreSQL client or pool error(s) occurred in the owned fixture.",
				));
			}
			if (cleanupStatus.unobservedNativeErrorExpectations.length) {
				cleanupFailures.push(new Error("One or more specifically expected PostgreSQL native error events were not observed."));
			}
		}
		if (failure && cleanupFailures.length) {
			throw new AggregateError([failure, ...cleanupFailures], `${failure.message}; interleaving cleanup also failed.`, {cause: failure});
		}
		if (failure) throw failure;
		if (cleanupFailures.length) throw new AggregateError(cleanupFailures, "Interleaving cleanup failed.");
	}

	async function pAssertNamedModifierPublicationSerializesWith (fixture, fnChange, scope, changeStartSql = "pg_advisory_xact_lock(hashtextextended($1, 6))") {
		const socket = new RealtimeTestSocket();
		const sequence = [];
		const eventId = crypto.randomUUID();
		const originalSend = socket.send.bind(socket);
		socket.send = message => {
			const parsed = JSON.parse(message);
			if (parsed.type === "event" && parsed.event?.id === eventId) sequence.push("publication-sent");
			originalSend(message);
		};
		const realtime = new HubRealtime({store: scope.store});
		const heldAuthorityRead = pCreateGate();
		const authorityReadReached = pCreateGate();
		const changeStarted = pCreateGate();
		scope.registerGate(heldAuthorityRead.resolve);
		const tasks = [];
		const trackTask = (name, fn) => {
			const task = scope.trackTask(name, fn);
			tasks.push(task);
			return task;
		};
		let failure = null;
		try {
			realtime.addConnection({
				socket,
				account: {id: coDm.id, displayName: coDm.displayName},
				session: {id: scope.coDmSession.id},
				membership: {id: fixture.membership.id, role: "co_dm"},
				campaignId: fixture.campaign.id,
				protocolVersion: "7",
			});
			scope.setQueryHandler(async (_client, args, pQuery) => {
				const sql = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
				if (sql.includes(changeStartSql)) changeStarted.resolve();
				const result = await pQuery();
				if (sql.includes("named modifier realtime authority target")) {
					authorityReadReached.resolve();
					await heldAuthorityRead.promise;
					scope.assertOpen();
				}
				return result;
			});
			trackTask("HubRealtime publication", () => realtime.pPublishEvent({
				id: eventId,
				sequence: 1,
				campaignId: fixture.campaign.id,
				aggregateType: "character",
				aggregateId: fixture.character.id,
				visibility: "all_members",
				type: "character.operation.applied",
				payload: {operation: {version: 2, kind: "named_modifier.add"}},
			}));
			await scope.waitForStage(authorityReadReached.promise, "the named-modifier authority read");
			let changeCompleted = false;
			trackTask("Campaign authority change", async () => {
				await fnChange(fixture);
				changeCompleted = true;
				sequence.push("change-complete");
			});
			await scope.waitForStage(changeStarted.promise, "the authority-change lock request");
			expect(changeCompleted).toBe(false);
			heldAuthorityRead.resolve();
			const outcomes = await scope.waitForStage(Promise.all(tasks), "publication and authority-change completion");
			const taskFailure = outcomes.find(outcome => outcome.status === "rejected");
			if (taskFailure) throw taskFailure.error;
			expect(socket.sent).toContainEqual(expect.objectContaining({type: "event", event: expect.objectContaining({id: eventId})}));
			expect(sequence.indexOf("publication-sent")).toBeGreaterThanOrEqual(0);
			expect(sequence.indexOf("publication-sent")).toBeLessThan(sequence.indexOf("change-complete"));
		} catch (error) {
			failure = error;
		} finally {
			heldAuthorityRead.resolve();
			socket.close();
		}
		if (failure) throw failure;
	}

	async function pAssertNamedModifierReaderFirstChangeSuppressesPublication (fixture, fnChange, scope) {
		const socket = new RealtimeTestSocket();
		const realtime = new HubRealtime({store: scope.store});
		const heldLookup = pCreateGate();
		const lookupReached = pCreateGate();
		scope.registerGate(heldLookup.resolve);
		scope.setQueryHandler(async (_client, args, pQuery) => {
			const result = await pQuery();
			const sql = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
			if (sql.includes("SELECT owner_account_id FROM hub.characters WHERE id = $1")) {
				lookupReached.resolve();
				await heldLookup.promise;
				scope.assertOpen();
			}
			return result;
		});
		const tasks = [];
		const trackTask = (name, fn) => {
			const task = scope.trackTask(name, fn);
			tasks.push(task);
			return task;
		};
		let failure = null;
		try {
			realtime.addConnection({
				socket,
				account: {id: coDm.id, displayName: coDm.displayName},
				session: {id: scope.coDmSession.id},
				membership: {id: fixture.membership.id, role: "co_dm"},
				campaignId: fixture.campaign.id,
				protocolVersion: "7",
			});
			trackTask("HubRealtime publication", () => realtime.pPublishEvent({
				id: crypto.randomUUID(),
				sequence: 1,
				campaignId: fixture.campaign.id,
				aggregateType: "character",
				aggregateId: fixture.character.id,
				visibility: "all_members",
				type: "character.operation.applied",
				payload: {operation: {version: 2, kind: "named_modifier.add"}},
			}));
			const publication = tasks[0];
			await scope.waitForStage(
				Promise.race([
					lookupReached.promise.then(() => ({kind: "lookup"})),
					publication.then(outcome => ({kind: "publication", outcome})),
				]).then(result => {
					if (result.kind === "publication") {
						if (result.outcome.status === "rejected") throw result.outcome.error;
						throw new Error("Publication settled before viewer lookup.");
					}
				}),
				"the viewer lookup",
			);
			const change = trackTask("Campaign authority change", () => fnChange(fixture));
			const changeOutcome = await scope.waitForStage(change, "the campaign authority change");
			if (changeOutcome.status === "rejected") throw changeOutcome.error;
			heldLookup.resolve();
			const outcomes = await scope.waitForStage(Promise.all(tasks), "reader-first publication completion");
			const taskFailure = outcomes.find(outcome => outcome.status === "rejected");
			if (taskFailure) throw taskFailure.error;
			expect(socket.sent).not.toContainEqual(expect.objectContaining({type: "event"}));
		} catch (error) {
			failure = error;
		} finally {
			heldLookup.resolve();
			socket.close();
		}
		if (failure) throw failure;
	}

	beforeAll(async () => {
		pool = new Pool({
			connectionString: process.env.HUB_TEST_POSTGRES_URL,
			ssl: false,
			max: 8,
		});
		store = new PostgresHubStore({
			pool,
			semanticOperationRegistry: getTestRegistry(),
		});
		await store.pCheckHealth();

		({account: dm, session: dmSession} = await pCreateAccountWithSession("Semantic DM"));
		({account: coDm, session: coDmSession} = await pCreateAccountWithSession("Semantic Co-DM"));
		({account: sourceOwner, session: sourceSession} = await pCreateAccountWithSession("Semantic Source"));
		({account: spectator, session: spectatorSession} = await pCreateAccountWithSession("Semantic Spectator"));
		({account: targetOwner, session: targetSession} = await pCreateAccountWithSession("Semantic Target"));
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Semantic PostgreSQL ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		coDmMembership = await pJoinCampaign({account: coDm, role: "co_dm"});
		sourceMembership = await pJoinCampaign({account: sourceOwner});
		await pJoinCampaign({account: spectator, role: "spectator"});
		await pJoinCampaign({account: targetOwner});

		sourceCharacter = (await store.pCreateCharacter({
			accountId: sourceOwner.id,
			campaignId: campaign.id,
			data: getCharacterData({
				name: "Source",
				features: [{name: "Steadying Word", source: "PHB"}],
			}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		targetCharacter = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: getCharacterData({name: "Target"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
	});

	afterAll(async () => {
		await pool?.end();
	});

	test("matches shared feature-resource consent bindings including mirrored uses", async () => {
		const resourceId = crypto.randomUUID();
		const featureId = crypto.randomUUID();
		const component = {
			kind: "feature_use",
			resourceId,
			featureRef: {uid: "blessing|phb"},
			amount: 1,
		};
		const sourceCost = {version: 1, components: [component]};
		const before = {
			resources: [{id: resourceId, featureId, featureRef: {uid: "blessing|phb"}, current: 2, max: 3}],
			features: [{id: featureId, resourceId, uses: {current: 2, max: 3}}],
			spellcasting: {innateSpells: [{resourceId, uses: {current: 2, max: 3}}]},
		};
		const unrelated = {...structuredClone(before), hp: {current: 10, max: 20}};
		const changedMirror = structuredClone(before);
		changedMirror.features[0].uses.current = 1;
		const getSqlBinding = async data => (await pool.query(
			`SELECT hub.peer_source_cost_binding_value($1::jsonb, $2::jsonb) AS binding`,
			[data, component],
		)).rows[0].binding;

		expect(await getSqlBinding(unrelated)).toEqual(await getSqlBinding(before));
		expect(hasSourceCostBindingChanged({beforeData: before, afterData: unrelated, sourceCost})).toBe(false);
		expect(await getSqlBinding(changedMirror)).not.toEqual(await getSqlBinding(before));
		expect(hasSourceCostBindingChanged({beforeData: before, afterData: changedMirror, sourceCost})).toBe(true);
	});

	test("commits privileged application, replay metadata, and watermark exactly once", async () => {
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: {kind: "hp.heal", version: 1, arguments: {amount: 2}},
		};
		const input = {
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: campaign.id,
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: request.operation,
			idempotencyKey: getIdempotency(commandId, request),
		};
		const [first, replay] = await Promise.all([
			store.pCreateStructuredAction(input),
			store.pCreateStructuredAction(input),
		]);

		expect(replay).toEqual(first);
		expect(first.operation).toMatchObject({
			operationId: expect.any(String),
			status: "applied",
			operation: {
				kind: "hp.heal",
				arguments: {amount: 2},
			},
			resultingCharacterRevision: 2,
		});

		const persisted = await pool.query(`
			SELECT c.revision, c.operation_watermark, c.data, so.applied_event_id,
				(SELECT count(*)::integer FROM hub.semantic_operation_commands soc WHERE soc.command_id = $2) AS command_count,
				(SELECT count(*)::integer FROM hub.domain_events de
					WHERE de.id = so.applied_event_id AND de.event_type = 'character.operation.applied') AS applied_event_count
			FROM hub.characters c
			JOIN hub.semantic_operations so ON so.target_character_id = c.id
			WHERE c.id = $1 AND so.id = $3
		`, [targetCharacter.id, commandId, first.operation.operationId]);
		expect(persisted.rows[0]).toMatchObject({
			revision: "2",
			operation_watermark: expect.any(String),
			applied_event_id: first.eventIds[0],
			command_count: 1,
			applied_event_count: 1,
		});
		expect(persisted.rows[0].data.hp.current).toBe(7);
		expect(Number(persisted.rows[0].operation_watermark)).toBeGreaterThan(0);

		await expect(store.pCreateStructuredAction({
			...input,
			operation: {kind: "hp.heal", version: 1, arguments: {amount: 3}},
			idempotencyKey: getIdempotency(commandId, {...request, operation: {kind: "hp.heal", version: 1, arguments: {amount: 3}}}),
		})).rejects.toMatchObject({code: "IDEMPOTENCY_KEY_REUSED"});
	});

	test("matches the direct-operation no-op contract without projection invalidations", async () => {
		const noOpCharacter = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: {
				...getCharacterData({name: "No-op target", hpCurrent: 20}),
				conditions: [{name: "Poisoned", source: "XPHB"}],
				spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {1: {current: 2, max: 2}}},
			},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const originalData = structuredClone(noOpCharacter.data);
		const cases = [
			["hp.heal", {amount: 5}],
			["condition.add", {condition: {name: "poisoned", source: "xphb"}}],
			["condition.remove", {condition: {name: "Prone", source: "XPHB"}}],
			["spell_slot.restore", {level: 1, amount: 1}],
		];

		let expectedRevision = noOpCharacter.revision;
		for (const [kind, args] of cases) {
			const commandId = crypto.randomUUID();
			const request = {
				commandId,
				targetCharacterId: noOpCharacter.id,
				operation: {kind, version: 1, arguments: args},
			};
			const input = {
				accountId: dm.id,
				sessionId: dmSession.id,
				campaignId: campaign.id,
				commandId,
				targetCharacterId: noOpCharacter.id,
				operation: request.operation,
				idempotencyKey: getIdempotency(commandId, request),
			};
			const first = await store.pCreateStructuredAction(input);
			const replay = await store.pCreateStructuredAction(input);
			expectedRevision++;

			expect(replay).toEqual(first);
			expect(first.operation).toMatchObject({
				status: "applied",
				changed: false,
				resultingCharacterRevision: expectedRevision,
			});
			expect(first.eventIds).toHaveLength(1);
			const persisted = await pool.query(`
				SELECT c.revision, c.operation_watermark, c.data, de.sequence, de.event_type,
					de.visible_account_ids, de.payload,
					(SELECT count(*)::integer
						FROM hub.audit_entries audit
						WHERE audit.target_type = 'semantic_operation'
							AND audit.target_id = $4
							AND audit.action = 'character.operation.applied') AS audit_count,
					(SELECT count(*)::integer
						FROM hub.outbox_entries outbox
						WHERE outbox.event_id = de.id) AS outbox_count,
					(SELECT count(*)::integer
						FROM hub.semantic_operation_commands command
						WHERE command.command_id = $5
							AND command.operation_id = $4) AS command_count,
					(SELECT count(*)::integer
						FROM hub.domain_events invalidation
						WHERE invalidation.campaign_id = $2
							AND invalidation.sequence > de.sequence
							AND invalidation.event_type = 'character.projection.invalidated') AS later_invalidations
				FROM hub.characters c
				JOIN hub.domain_events de ON de.id = $3
				WHERE c.id = $1
			`, [noOpCharacter.id, campaign.id, first.eventIds[0], first.operation.operationId, commandId]);
			expect(persisted.rows[0]).toMatchObject({
				revision: `${expectedRevision}`,
				operation_watermark: persisted.rows[0].sequence,
				data: originalData,
				event_type: "character.operation.applied",
				visible_account_ids: expect.arrayContaining([dm.id, coDm.id, targetOwner.id]),
				payload: expect.objectContaining({changed: false}),
				audit_count: 1,
				outbox_count: 1,
				command_count: 1,
				later_invalidations: 0,
			});
			expect(persisted.rows[0].visible_account_ids).not.toContain(sourceOwner.id);
		}
	});

	test("applies all six direct operation kinds with PostgreSQL parity", async () => {
		const directCharacter = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: {
				...getCharacterData({name: "Direct operation target", hpCurrent: 10}),
				conditions: [{name: "Prone", source: "XPHB"}],
				spellcasting: {spellsKnown: [], cantripsKnown: [], spellSlots: {1: {current: 2, max: 3}}},
			},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const cases = [
			["hp.damage", {amount: 3}, data => data.hp.current, 7],
			["hp.heal", {amount: 2}, data => data.hp.current, 9],
			["condition.add", {condition: {name: "Poisoned", source: "XPHB"}}, data => data.conditions, [
				{name: "Prone", source: "XPHB"},
				{name: "Poisoned", source: "XPHB"},
			]],
			["condition.remove", {condition: {name: "Prone", source: "XPHB"}}, data => data.conditions, [
				{name: "Poisoned", source: "XPHB"},
			]],
			["spell_slot.spend", {level: 1, amount: 1}, data => data.spellcasting.spellSlots[1].current, 1],
			["spell_slot.restore", {level: 1, amount: 1}, data => data.spellcasting.spellSlots[1].current, 2],
		];

		let revision = directCharacter.revision;
		for (const [kind, args, readResult, expected] of cases) {
			const commandId = crypto.randomUUID();
			const request = {
				commandId,
				targetCharacterId: directCharacter.id,
				operation: {kind, version: 1, arguments: args},
			};
			const result = await store.pCreateStructuredAction({
				accountId: dm.id,
				sessionId: dmSession.id,
				campaignId: campaign.id,
				commandId,
				targetCharacterId: directCharacter.id,
				operation: request.operation,
				idempotencyKey: getIdempotency(commandId, request),
			});
			revision++;
			expect(result.operation).toMatchObject({
				status: "applied",
				operation: {kind, arguments: args},
				resultingCharacterRevision: revision,
			});
			expect(result.eventIds).toHaveLength(2);
			const persisted = (await pool.query(`SELECT data FROM hub.characters WHERE id = $1`, [directCharacter.id])).rows[0].data;
			expect(readResult(persisted)).toEqual(expected);
		}
	});

	test("matches non-enumerating direct-operation role and lifecycle denials", async () => {
		const getInput = ({accountId, sessionId, campaignId = campaign.id, targetCharacterId}) => {
			const commandId = crypto.randomUUID();
			const request = {
				commandId,
				targetCharacterId,
				operation: {kind: "hp.damage", version: 1, arguments: {amount: 1}},
			};
			return {
				accountId,
				sessionId,
				campaignId,
				commandId,
				targetCharacterId,
				operation: request.operation,
				idempotencyKey: getIdempotency(commandId, request),
			};
		};
		const assertSameDenial = async ({accountId, sessionId, campaignId = campaign.id, targetId, code, status}) => {
			for (const targetCharacterId of [targetId, crypto.randomUUID()]) {
				await expect(store.pCreateStructuredAction(getInput({
					accountId,
					sessionId,
					campaignId,
					targetCharacterId,
				}))).rejects.toMatchObject({code, status});
			}
		};

		await assertSameDenial({
			accountId: sourceOwner.id,
			sessionId: sourceSession.id,
			targetId: targetCharacter.id,
			code: "OPERATION_FORBIDDEN",
			status: 403,
		});
		await assertSameDenial({
			accountId: spectator.id,
			sessionId: spectatorSession.id,
			targetId: targetCharacter.id,
			code: "OPERATION_FORBIDDEN",
			status: 403,
		});

		const {account: removedAccount, session: removedSession} = await pCreateAccountWithSession("Semantic Removed");
		const removedMembership = await pJoinCampaign({account: removedAccount});
		await store.pRemoveMember({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: removedMembership.id,
			idempotencyKey: crypto.randomUUID(),
		});
		await assertSameDenial({
			accountId: removedAccount.id,
			sessionId: removedSession.id,
			targetId: targetCharacter.id,
			code: "CAMPAIGN_NOT_FOUND",
			status: 404,
		});

		const archivedCampaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Archived semantic ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		const archivedTarget = (await store.pCreateCharacter({
			accountId: dm.id,
			campaignId: archivedCampaign.id,
			data: getCharacterData({name: "Archived target"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		await store.pArchiveCampaign({
			accountId: dm.id,
			campaignId: archivedCampaign.id,
			idempotencyKey: crypto.randomUUID(),
		});
		await assertSameDenial({
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: archivedCampaign.id,
			targetId: archivedTarget.id,
			code: "CAMPAIGN_NOT_FOUND",
			status: 404,
		});
	});

	test("serializes explicit target-owner approval and preserves source truth", async () => {
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			sourceCharacterId: sourceCharacter.id,
			sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
			effectTemplateId: "ability.steadying-word.heal",
			choice: {amount: 3},
			targetRef: targetCharacter.targetRef,
		};
		const proposed = await store.pCreateStructuredAction({
			accountId: sourceOwner.id,
			sessionId: sourceSession.id,
			campaignId: campaign.id,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});
		expect(proposed.operation).toMatchObject({status: "proposed", operationId: expect.any(String)});
		expect(proposed.operation).not.toHaveProperty("sourceCharacterId");

		const resolutions = await Promise.allSettled([3, 4].map(amount => {
			const resolveCommandId = crypto.randomUUID();
			const resolveRequest = {commandId: resolveCommandId, operationId: proposed.operation.operationId, decision: "accept"};
			return store.pResolveStructuredAction({
				accountId: targetOwner.id,
				sessionId: targetSession.id,
				campaignId: campaign.id,
				commandId: resolveCommandId,
				actionId: proposed.operation.operationId,
				decision: "accept",
				idempotencyKey: getIdempotency(resolveCommandId, {...resolveRequest, amount}),
			});
		}));
		const fulfilled = resolutions.filter(result => result.status === "fulfilled");
		const rejected = resolutions.filter(result => result.status === "rejected");
		expect(resolutions.map(result => result.status === "fulfilled" ? "fulfilled" : result.reason?.code)).toEqual(
			expect.arrayContaining(["fulfilled", "ACTION_NOT_FOUND"]),
		);
		expect(fulfilled).toHaveLength(1);
		expect(fulfilled[0].value.operation).toMatchObject({status: "applied", resultingCharacterRevision: 3});
		expect(rejected).toHaveLength(1);
		expect(rejected[0].reason).toMatchObject({code: "ACTION_NOT_FOUND"});

		const persisted = await pool.query(`
			SELECT
				(SELECT revision FROM hub.characters WHERE id = $1) AS source_revision,
				(SELECT data->'hp'->>'current' FROM hub.characters WHERE id = $2) AS target_hp,
				(SELECT count(*)::integer FROM hub.semantic_operation_commands WHERE operation_id = $3) AS command_count,
				(SELECT payload FROM hub.domain_events WHERE id = so.applied_event_id) AS applied_payload
			FROM hub.semantic_operations so
			WHERE so.id = $3
		`, [sourceCharacter.id, targetCharacter.id, proposed.operation.operationId]);
		expect(persisted.rows[0].source_revision).toBe("1");
		expect(persisted.rows[0].target_hp).toBe("10");
		expect(persisted.rows[0].command_count).toBe(2);
		expect(persisted.rows[0].applied_payload).toEqual({
			operation: {
				operationId: proposed.operation.operationId,
				kind: "hp.heal",
				version: 1,
				targetCharacterId: targetCharacter.id,
				arguments: {amount: 3},
			},
			resultingCharacterRevision: 3,
		});
	});

	test("lists a privacy-safe pending projection only for the target owner", async () => {
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			sourceCharacterId: sourceCharacter.id,
			sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
			effectTemplateId: "ability.steadying-word.heal",
			choice: {amount: 2},
			targetRef: targetCharacter.targetRef,
		};
		const proposed = await store.pCreateStructuredAction({
			accountId: sourceOwner.id,
			sessionId: sourceSession.id,
			campaignId: campaign.id,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});

		await expect(store.pListCharacterPendingActions({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			characterId: targetCharacter.id,
		})).resolves.toEqual([{
			actionId: proposed.operation.operationId,
			status: "proposed",
			expiresAt: expect.any(String),
			presentation: {
				sourceName: "Source",
				effectLabel: "Steadying Word",
				outcomeLabel: "Restore 2 hit points",
			},
			capabilities: {canApprove: true, canReject: true},
		}]);
		await expect(store.pListCharacterPendingActions({
			accountId: dm.id,
			campaignId: campaign.id,
			characterId: targetCharacter.id,
		})).rejects.toMatchObject({code: "CHARACTER_NOT_FOUND", status: 404});

		const event = await pool.query(`
			SELECT payload
			FROM hub.domain_events
			WHERE id = $1
		`, [proposed.eventIds[0]]);
		expect(event.rows[0].payload).not.toHaveProperty("sourceEntity");
		expect(event.rows[0].payload.effectOutcomeLabel).toBe("Restore 2 hit points");
		expect(event.rows[0].payload).not.toHaveProperty("effectTemplateId");
		expect(event.rows[0].payload).not.toHaveProperty("choice");
	});

	test("rejects approval after the original actor loses current target visibility", async () => {
		const privateTarget = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: getCharacterData({name: "Private Target"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			sourceCharacterId: sourceCharacter.id,
			sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
			effectTemplateId: "ability.steadying-word.heal",
			choice: {amount: 3},
			targetRef: privateTarget.targetRef,
		};
		const proposed = await store.pCreateStructuredAction({
			accountId: sourceOwner.id,
			sessionId: sourceSession.id,
			campaignId: campaign.id,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});
		await store.pSetProjectionPolicy({
			accountId: targetOwner.id,
			characterId: privateTarget.id,
			policy: {version: 1, preset: "private", overrides: {}},
			expectedProjectionRevision: privateTarget.projectionRevision,
			idempotencyKey: crypto.randomUUID(),
		});
		const resolveCommandId = crypto.randomUUID();
		const resolveRequest = {
			commandId: resolveCommandId,
			operationId: proposed.operation.operationId,
			decision: "accept",
		};
		await expect(store.pResolveStructuredAction({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			campaignId: campaign.id,
			commandId: resolveCommandId,
			actionId: proposed.operation.operationId,
			decision: "accept",
			idempotencyKey: getIdempotency(resolveCommandId, resolveRequest),
		})).rejects.toMatchObject({code: "PROPOSAL_STALE"});
		const persisted = await pool.query(`
			SELECT c.revision, c.data->'hp'->>'current' AS current_hp, so.status
			FROM hub.characters c
			JOIN hub.semantic_operations so ON so.target_character_id = c.id
			WHERE c.id = $1 AND so.id = $2
		`, [privateTarget.id, proposed.operation.operationId]);
		expect(persisted.rows[0]).toEqual({revision: "1", current_hp: "5", status: "proposed"});
	});

	test("resets a campaign-local operation watermark when a character moves campaigns", async () => {
		const movable = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: getCharacterData({name: "Movable Target"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			targetCharacterId: movable.id,
			operation: {kind: "hp.damage", version: 1, arguments: {amount: 1}},
		};
		const applied = await store.pCreateStructuredAction({
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: campaign.id,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});
		expect(applied.operationWatermark).toBeGreaterThan(0);
		const destination = (await store.pCreateCampaign({
			accountId: targetOwner.id,
			name: `Watermark destination ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		const moved = await store.pMoveCharacter({
			accountId: targetOwner.id,
			characterId: movable.id,
			campaignId: destination.id,
			idempotencyKey: crypto.randomUUID(),
		});
		expect(moved.character.operationWatermark).toBe(0);
		const cursor = await store.pGetCampaignCursor({accountId: targetOwner.id, campaignId: destination.id});
		expect(cursor.characterRefs).toContainEqual(expect.objectContaining({
			id: movable.id,
			operationWatermark: 0,
		}));
		const destinationCommandId = crypto.randomUUID();
		const destinationRequest = {
			commandId: destinationCommandId,
			targetCharacterId: movable.id,
			operation: {kind: "hp.damage", version: 1, arguments: {amount: 1}},
		};
		const destinationApplied = await store.pCreateStructuredAction({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			campaignId: destination.id,
			...destinationRequest,
			idempotencyKey: getIdempotency(destinationCommandId, destinationRequest),
		});
		expect(destinationApplied.operationWatermark).toBeGreaterThan(0);
		expect(destinationApplied.operationWatermark).toBeLessThan(applied.operationWatermark);
		const reloaded = await store.pGetCharacter({accountId: targetOwner.id, characterId: movable.id});
		expect(reloaded.character.data.hp.current).toBe(moved.character.data.hp.current - 1);
	});

	test("expires and lifecycle-cancels proposals with privacy-safe terminal events", async () => {
		const pPropose = async amount => {
			const commandId = crypto.randomUUID();
			const request = {
				commandId,
				sourceCharacterId: sourceCharacter.id,
				sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
				effectTemplateId: "ability.steadying-word.heal",
				choice: {amount},
				targetRef: targetCharacter.targetRef,
			};
			return store.pCreateStructuredAction({
				accountId: sourceOwner.id,
				sessionId: sourceSession.id,
				campaignId: campaign.id,
				...request,
				idempotencyKey: getIdempotency(commandId, request),
			});
		};

		const expiring = await pPropose(4);
		await pool.query(`
			UPDATE hub.semantic_operations
			SET created_at = now() - interval '25 hours',
				expires_at = now() - interval '1 hour'
			WHERE id = $1
		`, [expiring.operation.operationId]);
		await store.pListPendingActions({accountId: dm.id, campaignId: campaign.id});

		const cancellable = await pPropose(5);
		await store.pRemoveMember({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: sourceMembership.id,
			idempotencyKey: crypto.randomUUID(),
		});

		const terminal = await pool.query(`
			SELECT so.id, so.status, so.terminal_reason, de.event_type, de.visibility,
				de.visible_account_ids, de.payload
			FROM hub.semantic_operations so
			JOIN hub.domain_events de ON de.id = so.terminal_event_id
			WHERE so.id = ANY($1::uuid[])
			ORDER BY so.id
		`, [[expiring.operation.operationId, cancellable.operation.operationId]]);
		expect(terminal.rows.map(row => row.status).sort()).toEqual(["cancelled", "expired"]);
		for (const row of terminal.rows) {
			expect(row.visibility).toBe("explicit_accounts");
			expect(row.visible_account_ids).toEqual(expect.arrayContaining([sourceOwner.id, targetOwner.id]));
			expect(row.payload).toMatchObject({
				operationId: row.id,
				targetCharacterId: targetCharacter.id,
				status: row.status,
				reason: "unavailable",
			});
			expect(JSON.stringify(row.payload)).not.toContain(sourceOwner.id);
			expect(JSON.stringify(row.payload)).not.toContain(sourceCharacter.id);
		}
	});

	test("continues PostgreSQL replay past privacy-redacted pages by scanned sequence", async () => {
		const {account: hiddenOwner} = await pCreateAccountWithSession("Semantic Hidden");
		await pJoinCampaign({account: hiddenOwner});
		const hiddenCharacter = (await store.pCreateCharacter({
			accountId: hiddenOwner.id,
			campaignId: campaign.id,
			data: getCharacterData({name: "Hidden"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		await store.pSetProjectionPolicy({
			accountId: hiddenOwner.id,
			characterId: hiddenCharacter.id,
			policy: {version: 1, preset: "private", overrides: {}},
			expectedProjectionRevision: hiddenCharacter.projectionRevision,
			idempotencyKey: crypto.randomUUID(),
		});
		const before = await store.pGetCampaignCursor({accountId: targetOwner.id, campaignId: campaign.id});
		const hiddenEventCount = 501;
		const hiddenEventIds = Array.from({length: hiddenEventCount}, () => crypto.randomUUID());
		const advanced = await pool.query(`
			UPDATE hub.campaigns
			SET next_event_sequence = next_event_sequence + $2::integer
			WHERE id = $1
			RETURNING next_event_sequence - $2::integer AS first_sequence
		`, [campaign.id, hiddenEventCount]);
		await pool.query(`
			INSERT INTO hub.domain_events (
				id, campaign_id, sequence, event_type, actor_account_id,
				aggregate_type, aggregate_id, visibility, payload
			)
			SELECT event_id, $1, $2::bigint + ordinality - 1, 'roll.logged', $4,
				'character', $5, 'all_members', jsonb_build_object('total', ordinality)
			FROM unnest($3::uuid[]) WITH ORDINALITY AS generated(event_id, ordinality)
		`, [
			campaign.id,
			advanced.rows[0].first_sequence,
			hiddenEventIds,
			hiddenOwner.id,
			hiddenCharacter.id,
		]);
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: {kind: "hp.damage", version: 1, arguments: {amount: 1}},
		};
		const applied = await store.pCreateStructuredAction({
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: campaign.id,
			...request,
			idempotencyKey: getIdempotency(commandId, request),
		});

		const first = await store.pListVisibleEventPage({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			afterSequence: before.cursor.lastSequence,
			limit: 500,
		});
		expect(first.events).toEqual([]);
		expect(first.replay).toEqual({
			scannedThroughSequence: before.cursor.lastSequence + 500,
			hasMore: true,
		});
		const second = await store.pListVisibleEventPage({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			afterSequence: first.replay.scannedThroughSequence,
			limit: 500,
		});
		expect(second.events).toContainEqual(expect.objectContaining({
			type: "character.operation.applied",
			payload: expect.objectContaining({
				operation: expect.objectContaining({operationId: applied.operation.operationId}),
			}),
		}));
		expect(second.replay.hasMore).toBe(false);
		expect(second.replay.scannedThroughSequence).toBeGreaterThan(first.replay.scannedThroughSequence);
	});

	test("rolls back a heal against a document with no usable maximum", async () => {
		// A save written before the hit point maximum was first recalculated serialized
		// `max: 0`; clamping to it would have set the character to 0 hit points.
		await pool.query(`UPDATE hub.characters SET data = jsonb_set(data, '{hp}', $2::jsonb) WHERE id = $1`, [
			targetCharacter.id,
			JSON.stringify({current: 5, max: 0, temp: 0}),
		]);
		const before = await pool.query(`
			SELECT c.revision, c.operation_watermark, c.data,
				(SELECT count(*)::integer FROM hub.semantic_operations so WHERE so.target_character_id = c.id) AS operation_count
			FROM hub.characters c WHERE c.id = $1
		`, [targetCharacter.id]);
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: {kind: "hp.heal", version: 1, arguments: {amount: 10}},
		};

		await expect(store.pCreateStructuredAction({
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: campaign.id,
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: request.operation,
			idempotencyKey: getIdempotency(commandId, request),
		})).rejects.toMatchObject({code: "HP_MAX_UNAVAILABLE", status: 409});

		const after = await pool.query(`
			SELECT c.revision, c.operation_watermark, c.data,
				(SELECT count(*)::integer FROM hub.semantic_operations so WHERE so.target_character_id = c.id) AS operation_count,
				(SELECT count(*)::integer FROM hub.semantic_operation_commands soc WHERE soc.command_id = $2) AS command_count
			FROM hub.characters c WHERE c.id = $1
		`, [targetCharacter.id, commandId]);
		expect(after.rows[0].data.hp).toEqual({current: 5, max: 0, temp: 0});
		expect(after.rows[0].revision).toBe(before.rows[0].revision);
		expect(after.rows[0].operation_watermark).toBe(before.rows[0].operation_watermark);
		// Nothing was recorded: no new semantic operation row, and no command receipt to replay.
		expect(after.rows[0].operation_count).toBe(before.rows[0].operation_count);
		expect(after.rows[0].command_count).toBe(0);
	});

	test("clamps a committed heal to the applicable maximum and preserves it verbatim", async () => {
		await pool.query(`UPDATE hub.characters SET data = jsonb_set(data, '{hp}', $2::jsonb) WHERE id = $1`, [
			targetCharacter.id,
			JSON.stringify({current: 5, max: 20, temp: 0, effectiveMax: 30}),
		]);
		const commandId = crypto.randomUUID();
		const request = {
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: {kind: "hp.heal", version: 1, arguments: {amount: 100}},
		};

		await store.pCreateStructuredAction({
			accountId: dm.id,
			sessionId: dmSession.id,
			campaignId: campaign.id,
			commandId,
			targetCharacterId: targetCharacter.id,
			operation: request.operation,
			idempotencyKey: getIdempotency(commandId, request),
		});

		const persisted = await pool.query(`SELECT data FROM hub.characters WHERE id = $1`, [targetCharacter.id]);
		expect(persisted.rows[0].data.hp).toEqual({current: 30, max: 20, temp: 0, effectiveMax: 30});
	});

	test("atomically spends Cure Wounds once and permanently fences spent-then-restored consent", async () => {
		const {account: casterOwner, session: casterSession} = await pCreateAccountWithSession("Cost Caster");
		const {account: healedOwner, session: healedSession} = await pCreateAccountWithSession("Cost Target");
		await pJoinCampaign({account: casterOwner});
		await pJoinCampaign({account: healedOwner});
		const rulesVersion = (await store.pCreateRulesVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			schemaVersion: 1,
			rules: {},
			idempotencyKey: crypto.randomUUID(),
		})).rulesVersion;
		await store.pActivateRulesVersion({
			accountId: dm.id,
			campaignId: campaign.id,
			rulesVersionId: rulesVersion.id,
			idempotencyKey: crypto.randomUUID(),
		});
		const casterData = getCharacterData({name: "Cost Caster", hpCurrent: 20});
		casterData.abilities = {str: 10, dex: 10, con: 10, int: 10, wis: 16, cha: 10};
		casterData.abilityBonuses = {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0};
		casterData.classes = [{name: "Cleric", source: "PHB", level: 1, casterProgression: "full", spellcastingAbility: "wis"}];
		casterData.spellcasting = {
			ability: "wis",
			spellsKnown: [{name: "Cure Wounds", source: "PHB", level: 1, prepared: true, sourceClass: "Cleric"}],
			cantripsKnown: [],
			innateSpells: [],
			spellSlots: {1: {current: 1, max: 1}},
			pactSlots: {current: 0, max: 0, level: 0},
		};
		const healedData = getCharacterData({name: "Cost Target", hpCurrent: 5});
		healedData.hp.effectiveMax = 20;
		const caster = (await store.pCreateCharacter({
			accountId: casterOwner.id,
			campaignId: campaign.id,
			data: casterData,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const healed = (await store.pCreateCharacter({
			accountId: healedOwner.id,
			campaignId: campaign.id,
			data: healedData,
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const costStore = new PostgresHubStore({pool, peerSourceCostsEnabled: [campaign.id]});
		await expect(costStore.pGetCampaignContext({
			accountId: casterOwner.id,
			campaignId: campaign.id,
		})).resolves.toMatchObject({
			membership: {role: "player"},
			rulesVersion: {id: rulesVersion.id},
			capabilities: {
				peerSourceCosts: {
					enabled: true,
					contractVersion: 1,
					protocolVersion: 4,
					operationVersion: 1,
					resourceKinds: ["spell_slot", "item_charge", "inventory_quantity", "feature_use"],
					templateRegistryVersion: "peer-effects-v1",
				},
			},
		});
		await expect(pCheckPeerSourceCostsCampaignReadiness({
			queryable: pool,
			campaignIds: [campaign.id],
		})).resolves.toEqual({
			configuredCampaignCount: 1,
			readyCampaignCount: 1,
		});
		const dmSource = (await store.pCreateCharacter({
			accountId: dm.id,
			campaignId: campaign.id,
			data: structuredClone(casterData),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const dmTarget = (await store.pCreateCharacter({
			accountId: dm.id,
			campaignId: campaign.id,
			data: getCharacterData({name: "DM-owned Target"}),
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const expectOutOfScopeProposal = async ({account, session, sourceCharacter, targetCharacter}) => {
			const commandId = crypto.randomUUID();
			const request = {
				contractVersion: 1,
				commandId,
				sourceCharacterId: sourceCharacter.id,
				sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
				effectTemplateId: "spell.cure-wounds.heal",
				choice: {castLevel: 1},
				targetRef: targetCharacter.targetRef,
				rulesVersionId: rulesVersion.id,
			};
			await expect(costStore.pCreateStructuredAction({
				accountId: account.id,
				sessionId: session.id,
				campaignId: campaign.id,
				...request,
				protocolVersion: "4",
				idempotencyKey: getIdempotency(commandId, request),
			})).rejects.toMatchObject({code: "SOURCE_OR_TARGET_UNAVAILABLE", status: 404});
		};
		await expectOutOfScopeProposal({
			account: dm,
			session: dmSession,
			sourceCharacter: dmSource,
			targetCharacter: healed,
		});
		await expectOutOfScopeProposal({
			account: casterOwner,
			session: casterSession,
			sourceCharacter: caster,
			targetCharacter: dmTarget,
		});
		const proposalCommandId = crypto.randomUUID();
		const proposalRequest = {
			contractVersion: 1,
			commandId: proposalCommandId,
			sourceCharacterId: caster.id,
			sourceEntity: {type: "spell", uid: "cure wounds|phb", version: "phb-2014-v1"},
			effectTemplateId: "spell.cure-wounds.heal",
			choice: {castLevel: 1},
			targetRef: healed.targetRef,
			rulesVersionId: rulesVersion.id,
		};
		const proposed = await costStore.pCreateStructuredAction({
			accountId: casterOwner.id,
			sessionId: casterSession.id,
			campaignId: campaign.id,
			...proposalRequest,
			protocolVersion: "4",
			idempotencyKey: getIdempotency(proposalCommandId, proposalRequest),
		});
		expect(proposed.operation).toMatchObject({
			actionId: proposed.operation.operationId,
			status: "proposed",
			presentation: {
				effectLabel: "Cure Wounds",
				targetName: "Cost Target",
				outcomeLabel: expect.stringMatching(/^Restore \d+ hit point/),
			},
			sourceCostState: "pending",
			capabilities: {canCancel: true},
			sourceResult: {sourceCost: {components: [{kind: "spell_slot", level: 1, amount: 1}]}},
		});
		await expect(costStore.pListCharacterPendingActions({
			accountId: healedOwner.id,
			campaignId: campaign.id,
			characterId: healed.id,
		})).resolves.toEqual([expect.objectContaining({
			actionId: proposed.operation.operationId,
			contractVersion: 1,
			presentation: expect.objectContaining({effectLabel: "Cure Wounds", sourceName: "Cost Caster"}),
			capabilities: {canApprove: true, canReject: true},
		})]);
		await expect(costStore.pListCharacterOutgoingActions({
			accountId: casterOwner.id,
			campaignId: campaign.id,
			characterId: caster.id,
		})).resolves.toEqual([{
			actionId: proposed.operation.operationId,
			status: "proposed",
			expiresAt: expect.any(Date),
			presentation: {
				effectLabel: "Cure Wounds",
				targetName: "Cost Target",
				outcomeLabel: expect.stringMatching(/^Restore \d+ hit point/),
			},
			sourceCostState: "pending",
			capabilities: {canCancel: true},
		}]);
		await expect(costStore.pListCharacterOutgoingActions({
			accountId: healedOwner.id,
			campaignId: campaign.id,
			characterId: caster.id,
		})).rejects.toMatchObject({code: "CHARACTER_NOT_FOUND", status: 404});
		const resolve = () => {
			const commandId = crypto.randomUUID();
			const request = {
				contractVersion: 1,
				commandId,
				operationId: proposed.operation.operationId,
				decision: "accept",
			};
			return costStore.pResolveStructuredAction({
				accountId: healedOwner.id,
				sessionId: healedSession.id,
				campaignId: campaign.id,
				commandId,
				actionId: proposed.operation.operationId,
				decision: "accept",
				contractVersion: 1,
				protocolVersion: "4",
				idempotencyKey: getIdempotency(commandId, request),
			});
		};
		const [first, second] = await Promise.all([resolve(), resolve()]);
		expect({
			status: first.operation.status,
			failureCode: first.operation.failureCode,
			sourceCostState: first.operation.sourceCostState,
		}).toEqual({
			status: "applied",
			failureCode: undefined,
			sourceCostState: "consumed",
		});
		expect(first.operation).toMatchObject({
			status: "applied",
			leg: "target",
			operationLegKey: `${proposed.operation.operationId}/target`,
		});
		expect(second.operation).toMatchObject({
			status: "applied",
			leg: "target",
			operationLegKey: `${proposed.operation.operationId}/target`,
		});
		expect(first.operation).not.toHaveProperty("sourceResult");
		expect(JSON.stringify(first)).not.toContain("spell_slot");

		const persisted = await pool.query(`
			SELECT
				source.revision AS source_revision,
				source.data->'spellcasting'->'spellSlots'->'1'->>'current' AS slot_current,
				target.revision AS target_revision,
				target.data->'hp'->>'current' AS target_hp,
				so.status,
				so.source_cost_event_id,
				so.applied_event_id,
				(SELECT count(*)::integer
					FROM hub.domain_events de
					WHERE de.payload->>'operationId' = so.id::text
						AND de.event_type = 'character.operation.source_cost_consumed') AS source_event_count,
				(SELECT count(*)::integer
					FROM hub.semantic_operation_commands soc
					WHERE soc.operation_id = so.id) AS command_count
			FROM hub.semantic_operations so
			JOIN hub.characters source ON source.id = so.source_character_id
			JOIN hub.characters target ON target.id = so.target_character_id
			WHERE so.id = $1
		`, [proposed.operation.operationId]);
		expect(persisted.rows[0]).toMatchObject({
			source_revision: "2",
			slot_current: "0",
			target_revision: "2",
			status: "applied",
			source_cost_event_id: expect.any(String),
			applied_event_id: expect.any(String),
			source_event_count: 1,
			command_count: 3,
		});
		expect(Number(persisted.rows[0].target_hp)).toBeGreaterThan(5);
		await expect(costStore.pListCharacterOutgoingActions({
			accountId: casterOwner.id,
			campaignId: campaign.id,
			characterId: caster.id,
		})).resolves.toEqual([
			expect.objectContaining({
				actionId: proposed.operation.operationId,
				status: "applied",
				sourceCostState: "consumed",
				capabilities: {canCancel: false},
			}),
		]);

		await pool.query(`
			UPDATE hub.characters
			SET data = jsonb_set(data, '{spellcasting,spellSlots,1,current}', '1'::jsonb)
			WHERE id = $1
		`, [caster.id]);
		const abaCommandId = crypto.randomUUID();
		const abaRequest = {
			...proposalRequest,
			commandId: abaCommandId,
		};
		const abaProposal = await costStore.pCreateStructuredAction({
			accountId: casterOwner.id,
			sessionId: casterSession.id,
			campaignId: campaign.id,
			...abaRequest,
			protocolVersion: "4",
			idempotencyKey: getIdempotency(abaCommandId, abaRequest),
		});
		const hpBeforeAba = Number((await pool.query(
			`SELECT data->'hp'->>'current' AS hp FROM hub.characters WHERE id = $1`,
			[healed.id],
		)).rows[0].hp);
		for (const current of [0, 1]) {
			await pool.query(`
				UPDATE hub.characters
				SET data = jsonb_set(data, '{spellcasting,spellSlots,1,current}', to_jsonb($2::integer))
				WHERE id = $1
			`, [caster.id, current]);
		}
		const abaResolveCommandId = crypto.randomUUID();
		const abaResolveRequest = {
			contractVersion: 1,
			commandId: abaResolveCommandId,
			operationId: abaProposal.operation.operationId,
			decision: "accept",
		};
		const abaResult = await costStore.pResolveStructuredAction({
			accountId: healedOwner.id,
			sessionId: healedSession.id,
			campaignId: campaign.id,
			commandId: abaResolveCommandId,
			actionId: abaProposal.operation.operationId,
			decision: "accept",
			contractVersion: 1,
			protocolVersion: "4",
			idempotencyKey: getIdempotency(abaResolveCommandId, abaResolveRequest),
		});
		expect(abaResult.operation).toMatchObject({
			status: "failed",
			sourceCostState: "not_consumed",
			failureCode: "unavailable",
		});
		const abaPersisted = await pool.query(`
			SELECT
				so.source_cost_invalidated,
				source.data->'spellcasting'->'spellSlots'->'1'->>'current' AS slot_current,
				target.data->'hp'->>'current' AS target_hp
			FROM hub.semantic_operations so
			JOIN hub.characters source ON source.id = so.source_character_id
			JOIN hub.characters target ON target.id = so.target_character_id
			WHERE so.id = $1
		`, [abaProposal.operation.operationId]);
		expect(abaPersisted.rows[0]).toMatchObject({
			source_cost_invalidated: true,
			slot_current: "1",
			target_hp: String(hpBeforeAba),
		});

		for (const scenario of [
			{label: "full", hp: {current: 20, max: 20, effectiveMax: 20, temp: 0}},
			{label: "malformed", hp: {current: "hidden", max: 20, temp: 0}},
			{label: "missing", hp: null},
		]) {
			if (scenario.hp == null) {
				await pool.query(`UPDATE hub.characters SET data = data - 'hp' WHERE id = $1`, [healed.id]);
			} else {
				await pool.query(
					`UPDATE hub.characters SET data = jsonb_set(data, '{hp}', $2::jsonb) WHERE id = $1`,
					[healed.id, JSON.stringify(scenario.hp)],
				);
			}
			const commandId = crypto.randomUUID();
			const request = {...proposalRequest, commandId};
			const proposal = await costStore.pCreateStructuredAction({
				accountId: casterOwner.id,
				sessionId: casterSession.id,
				campaignId: campaign.id,
				...request,
				protocolVersion: "4",
				idempotencyKey: getIdempotency(commandId, request),
			});
			expect(proposal.operation).toMatchObject({
				status: "proposed",
				sourceCostState: "pending",
			});

			const resolveCommandId = crypto.randomUUID();
			const resolveRequest = {
				contractVersion: 1,
				commandId: resolveCommandId,
				operationId: proposal.operation.operationId,
				decision: "accept",
			};
			const failed = await costStore.pResolveStructuredAction({
				accountId: healedOwner.id,
				sessionId: healedSession.id,
				campaignId: campaign.id,
				commandId: resolveCommandId,
				actionId: proposal.operation.operationId,
				decision: "accept",
				contractVersion: 1,
				protocolVersion: "4",
				idempotencyKey: getIdempotency(resolveCommandId, resolveRequest),
			});
			expect(failed.operation).toMatchObject({
				status: "failed",
				sourceCostState: "not_consumed",
				failureCode: "TARGET_EFFECT_UNAVAILABLE",
			});
			const persistedFailure = await pool.query(`
				SELECT
					so.private_failure_code,
					source.data->'spellcasting'->'spellSlots'->'1'->>'current' AS slot_current,
					target.data->'hp' AS target_hp
				FROM hub.semantic_operations so
				JOIN hub.characters source ON source.id = so.source_character_id
				JOIN hub.characters target ON target.id = so.target_character_id
				WHERE so.id = $1
			`, [proposal.operation.operationId]);
			expect(persistedFailure.rows[0]).toMatchObject({
				private_failure_code: "TARGET_EFFECT_UNAVAILABLE",
				slot_current: "1",
				target_hp: scenario.hp,
			});
			const outgoing = await costStore.pListCharacterOutgoingActions({
				accountId: casterOwner.id,
				campaignId: campaign.id,
				characterId: caster.id,
			});
			expect(outgoing.find(action => action.actionId === proposal.operation.operationId)).toMatchObject({
				status: "failed",
				sourceCostState: "not_consumed",
				failureCode: "unavailable",
			});
		}

		await store.pArchiveCampaign({
			accountId: dm.id,
			campaignId: campaign.id,
			idempotencyKey: crypto.randomUUID(),
		});
		await expect(costStore.pGetCampaignContext({
			accountId: casterOwner.id,
			campaignId: campaign.id,
		})).resolves.toMatchObject({
			capabilities: {peerSourceCosts: {enabled: false}},
		});
		await expect(pCheckPeerSourceCostsCampaignReadiness({
			queryable: pool,
			campaignIds: [campaign.id],
		})).rejects.toMatchObject({
			code: "CAMPAIGN_ROLLOUT_NOT_READY",
			details: {
				blockers: [{campaignId: campaign.id, reason: "campaign_not_active"}],
			},
		});
	});

	test("applies version-2 named modifiers atomically, serializes concurrent writes, and rechecks replay authority", async () => {
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Named modifier PostgreSQL ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		coDmMembership = await pJoinCampaign({account: coDm, role: "co_dm"});
		const targetOwnerMembership = await pJoinCampaign({account: targetOwner});
		await pJoinCampaign({account: sourceOwner, campaignId: campaign.id});
		const directTarget = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: {...getCharacterData({name: "Named modifier target"}), namedModifiers: []},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const ownerLease = await store.pAcquireCharacterLease({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			characterId: directTarget.id,
			protocolVersion: "6",
		});
		const ownerPatchKey = crypto.randomUUID();
		const ownerPatchRequest = {
			characterId: directTarget.id,
			baseRevision: directTarget.revision,
			leaseEpoch: ownerLease.epoch,
			patches: [],
		};
		const ownerPatchInput = {
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			characterId: directTarget.id,
			baseRevision: directTarget.revision,
			leaseEpoch: ownerLease.epoch,
			patches: [],
			protocolVersion: "6",
			idempotencyKey: getIdempotency(ownerPatchKey, ownerPatchRequest),
		};
		await store.pPatchCharacter(ownerPatchInput);
		const makeInput = ({actor, session, commandId, operation}) => {
			const request = {commandId, targetCharacterId: directTarget.id, operation};
			return {
				accountId: actor.id,
				sessionId: session.id,
				campaignId: campaign.id,
				commandId,
				targetCharacterId: directTarget.id,
				operation,
				idempotencyKey: getIdempotency(commandId, request),
			};
		};
		const addCommandId = crypto.randomUUID();
		const addInput = makeInput({
			actor: dm,
			session: dmSession,
			commandId: addCommandId,
			operation: {
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "Field blessing", type: "save:wis", value: 2, note: "Private DM note"}},
			},
		});
		const [added, replay] = await Promise.all([
			store.pCreateStructuredAction(addInput),
			store.pCreateStructuredAction(addInput),
		]);
		expect(replay).toEqual(added);
		expect(added.operation).toMatchObject({
			status: "applied",
			operation: {
				operationId: expect.any(String),
				kind: "named_modifier.add",
				version: 2,
				arguments: {
					modifier: {
						id: added.operation.operationId,
						name: "Field blessing",
						type: "save:wis",
						value: 2,
						note: "Private DM note",
					},
				},
			},
		});

		const persistedAdd = await pool.query(`
			SELECT character.data, character.revision, event.visible_account_ids,
				(SELECT count(*)::integer FROM hub.audit_entries audit
					WHERE audit.target_id = $2 AND audit.action = 'character.operation.applied') AS audit_count,
				(SELECT count(*)::integer FROM hub.outbox_entries outbox
					WHERE outbox.event_id = $3) AS outbox_count
			FROM hub.characters character
			JOIN hub.domain_events event ON event.id = $3
			WHERE character.id = $1
		`, [directTarget.id, added.operation.operationId, added.eventIds[0]]);
		expect(persistedAdd.rows[0]).toMatchObject({
			revision: "2",
			visible_account_ids: expect.arrayContaining([dm.id, coDm.id, targetOwner.id]),
			audit_count: 1,
			outbox_count: 1,
		});
		expect(persistedAdd.rows[0].data.namedModifiers).toHaveLength(1);
		expect(persistedAdd.rows[0].visible_account_ids).not.toContain(sourceOwner.id);

		for (const accountId of [targetOwner.id, dm.id, coDm.id]) {
			await expect(store.pGetCharacter({
				accountId,
				characterId: directTarget.id,
				protocolVersion: "6",
			})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
			await expect(store.pListCampaignCharacterProjections({
				accountId,
				campaignId: campaign.id,
				protocolVersion: "6",
			})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
			await expect(store.pGetCampaignSnapshot({
				accountId,
				campaignId: campaign.id,
				protocolVersion: "6",
			})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
			await expect(store.pListCharacters({
				accountId,
				campaignId: campaign.id,
				protocolVersion: "6",
			})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
		}
		const peerCharacter = await store.pGetCharacter({
			accountId: sourceOwner.id,
			characterId: directTarget.id,
			protocolVersion: "6",
		});
		const peerProjection = await store.pListCampaignCharacterProjections({
			accountId: sourceOwner.id,
			campaignId: campaign.id,
			protocolVersion: "6",
		});
		const peerSnapshot = await store.pGetCampaignSnapshot({
			accountId: sourceOwner.id,
			campaignId: campaign.id,
			protocolVersion: "6",
		});
		const peerEvents = await store.pListVisibleEventPage({
			accountId: sourceOwner.id,
			campaignId: campaign.id,
			afterSequence: 0,
		});
		expect(JSON.stringify({peerCharacter, peerProjection, peerSnapshot, peerEvents})).not.toContain("Field blessing");
		expect(peerEvents.events.some(event => event.payload?.operation?.kind?.startsWith("named_modifier."))).toBe(false);

		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'hp.damage', '{"amount":1}'::jsonb, 700001)
		`, [crypto.randomUUID(), campaign.id, directTarget.id]))
			.rejects.toMatchObject({code: "23514"});

		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES (
				$1, $2, $3, 'applied', 3, 'named_modifier.add',
				'{"modifier":{"id":"invalid","name":"Bad version","type":"ac","value":1,"note":"","enabled":true}}'::jsonb,
				700003
			)
		`, [crypto.randomUUID(), campaign.id, directTarget.id]))
			.rejects.toMatchObject({code: "23514"});

		const unsupportedModifierOperationId = crypto.randomUUID();
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.add', $4::jsonb, 700004)
		`, [
			unsupportedModifierOperationId,
			campaign.id,
			directTarget.id,
			JSON.stringify({modifier: {
				id: unsupportedModifierOperationId,
				name: "Unsupported type",
				type: "not-a-consumer",
				value: 1,
				note: "",
				enabled: true,
			}}),
		])).rejects.toMatchObject({code: "23514"});

		const forgedSourceOperationId = crypto.randomUUID();
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, source_character_id, target_character_id, target_ref,
				status, version, kind, arguments, source_entity, effect_template_id, choice,
				resulting_character_revision
			) VALUES (
				$1, $2, $3, $3, $4, 'applied', 2, 'named_modifier.add', $5::jsonb,
				'{"type":"ability","uid":"forged","version":"v1"}'::jsonb, 'forged-template',
				'{}'::jsonb, 700002
			)
		`, [
			forgedSourceOperationId,
			campaign.id,
			directTarget.id,
			crypto.randomUUID(),
			JSON.stringify({modifier: {
				id: forgedSourceOperationId,
				name: "Forged source",
				type: "ac",
				value: 1,
				note: "",
				enabled: true,
			}}),
		])).rejects.toMatchObject({code: "23514"});

		for (const modifier of [
			{name: "Unsupported spell attack target", type: "attack:spell", value: 1},
			{name: "Unsupported HP alias", type: "hp:max", value: 1},
			{name: "Conditional AC", type: "ac", value: 1, conditional: "while raging"},
			{name: "Scaled damage", type: "damage", value: 1, perLevel: true},
			{name: "Scaled per-level HP", type: "hp", value: 1, perLevel: true, proficiencyBonus: true},
			{name: "Ability scaling on AC", type: "ac", value: 1, abilityMod: "str"},
			{name: "Ability scaling on all skills", type: "skill:all", value: 1, abilityMod: "wis"},
		]) {
			const invalidId = crypto.randomUUID();
			await expect(pool.query(`
				INSERT INTO hub.semantic_operations (
					id, campaign_id, target_character_id, status, version, kind, arguments,
					resulting_character_revision
				) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.add', $4::jsonb, 700005)
			`, [
				invalidId,
				campaign.id,
				directTarget.id,
				JSON.stringify({modifier: {
					id: invalidId,
					note: "",
					enabled: true,
					...modifier,
				}}),
			])).rejects.toMatchObject({code: "23514"});
		}
		const bareDieOperationId = crypto.randomUUID();
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.add', $4::jsonb, 700007)
		`, [
			bareDieOperationId,
			campaign.id,
			directTarget.id,
			JSON.stringify({modifier: {
				id: bareDieOperationId,
				name: "Bare die",
				type: "skill:arcana",
				value: 0,
				note: "",
				enabled: true,
				bonusDie: "d4",
			}}),
		])).rejects.toMatchObject({code: "23514"});
		const canonicalDieOperationId = crypto.randomUUID();
		await pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.add', $4::jsonb, 700008)
		`, [
			canonicalDieOperationId,
			campaign.id,
			directTarget.id,
			JSON.stringify({modifier: {
				id: canonicalDieOperationId,
				name: "Canonical die",
				type: "skill:arcana",
				value: 0,
				note: "",
				enabled: true,
				bonusDie: "1d4",
			}}),
		]);
		const canonicalDieRow = await pool.query(`
			SELECT arguments->'modifier'->>'bonusDie' AS bonus_die
			FROM hub.semantic_operations WHERE id = $1
		`, [canonicalDieOperationId]);
		expect(canonicalDieRow.rows[0].bonus_die).toBe("1d4");
		const legacyModifierIdOperationId = crypto.randomUUID();
		await pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.remove', $4::jsonb, 700009)
		`, [
			legacyModifierIdOperationId,
			campaign.id,
			directTarget.id,
			JSON.stringify({modifierId: "legacy<id"}),
		]);
		const legacyModifierIdRow = await pool.query(`
			SELECT arguments->>'modifierId' AS modifier_id
			FROM hub.semantic_operations WHERE id = $1
		`, [legacyModifierIdOperationId]);
		expect(legacyModifierIdRow.rows[0].modifier_id).toBe("legacy<id");
		const invalidUpdateId = crypto.randomUUID();
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.update', $4::jsonb, 700006)
		`, [
			invalidUpdateId,
			campaign.id,
			directTarget.id,
			JSON.stringify({
				modifierId: crypto.randomUUID(),
				updates: {
					type: "ac",
					conditional: "while raging",
					abilityMod: "str",
				},
			}),
		])).rejects.toMatchObject({code: "23514"});
		const whitespaceModifierIdOperationId = crypto.randomUUID();
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'named_modifier.remove', $4::jsonb, 700010)
		`, [
			whitespaceModifierIdOperationId,
			campaign.id,
			directTarget.id,
			JSON.stringify({modifierId: " legacy-id"}),
		])).rejects.toMatchObject({code: "23514"});

		const updateCommandId = crypto.randomUUID();
		const updateInput = makeInput({
			actor: dm,
			session: dmSession,
			commandId: updateCommandId,
			operation: {
				kind: "named_modifier.update",
				version: 2,
				arguments: {modifierId: added.operation.operationId, updates: {value: 4}},
			},
		});
		const updated = await store.pCreateStructuredAction(updateInput);
		expect(updated.operation.status).toBe("applied");
		const noOpCommandId = crypto.randomUUID();
		const noOp = await store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			commandId: noOpCommandId,
			operation: updateInput.operation,
		}));
		expect(noOp.operation).toMatchObject({changed: false, operation: {kind: "named_modifier.update"}});
		expect(noOp.eventIds).toHaveLength(1);

		await expect(store.pCreateStructuredAction({
			...addInput,
			idempotencyKey: getIdempotency(addCommandId, {
				commandId: addCommandId,
				targetCharacterId: directTarget.id,
				operation: {kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Changed", type: "ac", value: 1}}},
			}),
			operation: {kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Changed", type: "ac", value: 1}}},
		})).rejects.toMatchObject({code: "IDEMPOTENCY_KEY_REUSED"});

		const concurrentWrites = await Promise.all(["Concurrent A", "Concurrent B"].map((name, index) => {
			const commandId = crypto.randomUUID();
			return store.pCreateStructuredAction(makeInput({
				actor: dm,
				session: dmSession,
				commandId,
				operation: {
					kind: "named_modifier.add",
					version: 2,
					arguments: {modifier: {name, type: "ac", value: index + 1}},
				},
			}));
		}));
		expect(concurrentWrites).toHaveLength(2);
		const afterConcurrent = await pool.query(`SELECT data->'namedModifiers' AS modifiers FROM hub.characters WHERE id = $1`, [directTarget.id]);
		expect(afterConcurrent.rows[0].modifiers).toHaveLength(3);

		const coDmCommandId = crypto.randomUUID();
		const coDmInput = makeInput({
			actor: coDm,
			session: coDmSession,
			commandId: coDmCommandId,
			operation: {
				kind: "named_modifier.add",
				version: 2,
				arguments: {modifier: {name: "Co-DM action", type: "ac", value: 1}},
			},
		});
		const coDmApplied = await store.pCreateStructuredAction(coDmInput);
		await store.pChangeMemberRole({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: coDmMembership.id,
			role: "player",
			idempotencyKey: crypto.randomUUID(),
		});
		await expect(store.pCreateStructuredAction(coDmInput)).rejects.toMatchObject({code: "OPERATION_FORBIDDEN"});
		expect(coDmApplied.operation.status).toBe("applied");
		const demotedEvents = await store.pListVisibleEventPage({accountId: coDm.id, campaignId: campaign.id, afterSequence: 0});
		expect(demotedEvents.events.some(event => event.payload?.operation?.kind?.startsWith("named_modifier."))).toBe(false);
		expect(JSON.stringify(demotedEvents)).not.toContain("Co-DM action");
		const coDmAppliedEvent = (await store.pListVisibleEventPage({accountId: dm.id, campaignId: campaign.id, afterSequence: 0}))
			.events.find(event => event.id === coDmApplied.eventIds[0]);
		expect(coDmAppliedEvent).toBeTruthy();
		await expect(store.redactEventForViewer({event: coDmAppliedEvent, accountId: coDm.id, role: "player"})).resolves.toBeNull();
		await expect(store.redactEventForViewer({event: coDmAppliedEvent, accountId: sourceOwner.id, role: "player"})).resolves.toBeNull();
		await expect(store.redactEventForViewer({event: coDmAppliedEvent, accountId: targetOwner.id, role: "player"}))
			.resolves.toMatchObject({id: coDmAppliedEvent.id, visibleAccountIds: null});
		await store.pChangeMemberRole({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: coDmMembership.id,
			role: "co_dm",
			idempotencyKey: crypto.randomUUID(),
		});
		await expect(store.pCreateStructuredAction(coDmInput)).resolves.toEqual(coDmApplied);
		expect((await store.pListVisibleEventPage({accountId: coDm.id, campaignId: campaign.id, afterSequence: 0}))
			.events.map(event => event.id)).toContain(coDmApplied.eventIds[0]);

		const removeCommandId = crypto.randomUUID();
		const removeInput = makeInput({
			actor: dm,
			session: dmSession,
			commandId: removeCommandId,
			operation: {
				kind: "named_modifier.remove",
				version: 2,
				arguments: {modifierId: added.operation.operationId},
			},
		});
		const removed = await store.pCreateStructuredAction(removeInput);
		expect(removed.operation.status).toBe("applied");
		await expect(store.pPatchCharacter(ownerPatchInput)).rejects.toMatchObject({
			code: "PROTOCOL_UPDATE_REQUIRED",
			status: 426,
		});
		await expect(store.pAcquireCharacterLease({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			characterId: directTarget.id,
			protocolVersion: "6",
		})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
		await expect(store.pAcquireCharacterLease({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			characterId: directTarget.id,
			protocolVersion: "7",
		})).resolves.toMatchObject({characterId: directTarget.id});
		const finalState = await pool.query(`SELECT data->'namedModifiers' AS modifiers FROM hub.characters WHERE id = $1`, [directTarget.id]);
		expect(finalState.rows[0].modifiers).toHaveLength(3);
		await store.pRemoveMember({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: targetOwnerMembership.id,
			idempotencyKey: crypto.randomUUID(),
		});
		const eventCountBeforeRemovedOwnerRetry = (await pool.query(`SELECT count(*)::int AS count FROM hub.domain_events WHERE campaign_id = $1`, [campaign.id])).rows[0].count;
		await expect(store.pCreateStructuredAction(removeInput)).rejects.toMatchObject({code: "CHARACTER_NOT_FOUND", status: 404});
		expect((await pool.query(`SELECT count(*)::int AS count FROM hub.domain_events WHERE campaign_id = $1`, [campaign.id])).rows[0].count)
			.toBe(eventCountBeforeRemovedOwnerRetry);
		await store.pArchiveCampaign({
			accountId: dm.id,
			campaignId: campaign.id,
			idempotencyKey: crypto.randomUUID(),
		});
	});

	test("applies server-built effect groups atomically with linked-member fences, constraint, and replay authority", async () => {
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Effect group PostgreSQL ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		coDmMembership = await pJoinCampaign({account: coDm, role: "co_dm"});
		await pJoinCampaign({account: targetOwner});
		await pJoinCampaign({account: sourceOwner, campaignId: campaign.id});
		const directTarget = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: {...getCharacterData({name: "Effect group target"}), ...DERIVED_HP_DATA, conditions: []},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const makeInput = ({actor, session, commandId = crypto.randomUUID(), operation}) => ({
			accountId: actor.id,
			sessionId: session.id,
			campaignId: campaign.id,
			commandId,
			targetCharacterId: directTarget.id,
			operation,
			idempotencyKey: getIdempotency(commandId, {commandId, targetCharacterId: directTarget.id, operation}),
		});
		const filthFever = {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}};
		const getGroupOperation = (kind, group = filthFever) => ({
			kind,
			version: 2,
			arguments: {group, mechanicsVersion: "hub-effect-mechanics-v1"},
		});
		const readTarget = async () => (await pool.query(`SELECT data, revision FROM hub.characters WHERE id = $1`, [directTarget.id])).rows[0];

		await expect(store.pCreateStructuredAction(makeInput({actor: targetOwner, session: targetSession, operation: getGroupOperation("effect_group.apply")})))
			.rejects.toMatchObject({code: "OPERATION_FORBIDDEN"});
		await expect(store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			operation: {...getGroupOperation("effect_group.apply"), arguments: {...getGroupOperation("effect_group.apply").arguments, modifiers: []}},
		}))).rejects.toMatchObject({code: "OPERATION_INVALID"});

		const applyInput = makeInput({actor: dm, session: dmSession, operation: getGroupOperation("effect_group.apply")});
		const [applied, replay] = await Promise.all([
			store.pCreateStructuredAction(applyInput),
			store.pCreateStructuredAction(applyInput),
		]);
		expect(replay).toEqual(applied);
		const operationId = applied.operation.operationId;
		const afterApply = await readTarget();
		expect(afterApply.data.conditions).toEqual([{name: "Filth Fever", source: "PHB"}]);
		expect(afterApply.data.namedModifiers.map(modifier => modifier.id)).toEqual([`${operationId}:1`, `${operationId}:2`]);
		expect(afterApply.data.namedModifiers.every(modifier => modifier.effectGroup?.key === "disease:filth fever|phb")).toBe(true);
		const storedRow = (await pool.query(`SELECT version, kind, arguments FROM hub.semantic_operations WHERE id = $1`, [operationId])).rows[0];
		expect(storedRow).toMatchObject({version: 2, kind: "effect_group.apply"});
		expect(storedRow.arguments.modifiers).toHaveLength(2);
		// Re-normalizing the stored jsonb (whose key order PostgreSQL rewrites) must still equal the server-built contents.
		await expect(store.pCreateStructuredAction(applyInput)).resolves.toEqual(applied);

		const duplicate = await store.pCreateStructuredAction(makeInput({actor: coDm, session: coDmSession, operation: getGroupOperation("effect_group.apply")}));
		expect(duplicate.operation.changed).toBe(false);
		const revisionBeforeFences = (await readTarget()).revision;
		await expect(store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			operation: {kind: "named_modifier.remove", version: 2, arguments: {modifierId: `${operationId}:1`}},
		}))).rejects.toMatchObject({code: "OPERATION_MODIFIER_GROUPED", status: 403});
		await expect(store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			operation: {kind: "named_modifier.update", version: 2, arguments: {modifierId: `${operationId}:2`, updates: {value: 2}}},
		}))).rejects.toMatchObject({code: "OPERATION_MODIFIER_GROUPED", status: 403});
		await expect(store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			operation: {kind: "condition.remove", version: 1, arguments: {condition: {name: "Filth Fever", source: "PHB"}}},
		}))).rejects.toMatchObject({code: "OPERATION_EFFECT_GROUP_LINKED", status: 409});
		expect((await readTarget()).revision).toBe(revisionBeforeFences);

		for (const accountId of [targetOwner.id, dm.id]) {
			await expect(store.pGetCharacter({accountId, characterId: directTarget.id, protocolVersion: "6"}))
				.rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});
		}
		const peerEvents = await store.pListVisibleEventPage({accountId: sourceOwner.id, campaignId: campaign.id, afterSequence: 0});
		const peerProjection = await store.pListCampaignCharacterProjections({accountId: sourceOwner.id, campaignId: campaign.id, protocolVersion: "6"});
		expect(JSON.stringify(peerEvents)).not.toContain("effect_group.");
		expect(JSON.stringify(peerEvents)).not.toContain("Filth Fever");
		// The marker projects like any v1 condition under the existing peer-profile policy; linked contents never do.
		expect(JSON.stringify(peerProjection)).not.toContain("effectGroup");
		expect(JSON.stringify(peerProjection)).not.toContain(operationId);
		const ownerEvents = await store.pListVisibleEventPage({accountId: targetOwner.id, campaignId: campaign.id, afterSequence: 0});
		const appliedEvent = ownerEvents.events.find(event => event.id === applied.eventIds[0]);
		expect(appliedEvent?.payload?.operation?.kind).toBe("effect_group.apply");
		await expect(store.redactEventForViewer({event: appliedEvent, accountId: sourceOwner.id, role: "player"})).resolves.toBeNull();

		const badGroupId = crypto.randomUUID();
		const getApplyRow = (id, overrides = {}) => JSON.stringify({
			group: {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}, key: "disease:filth fever|phb"},
			mechanicsVersion: "hub-effect-mechanics-v1",
			marker: {name: "Filth Fever", source: "PHB"},
			modifiers: [{id: `${id}:1`, name: "Filth Fever", type: "check:str", value: 0, note: "", enabled: true, disadvantage: true, effectGroup: {kind: "disease", key: "disease:filth fever|phb", operationId: id}}],
			...overrides,
		});
		const insertApplyRow = (id, args) => pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', $4, 'effect_group.apply', $5::jsonb, 710001)
		`, [id, campaign.id, directTarget.id, args.version || 2, args.json]);
		const validRowId = crypto.randomUUID();
		await insertApplyRow(validRowId, {json: getApplyRow(validRowId)});
		for (const [label, overrides, version] of [
			["v1 effect group", {}, 1],
			["foreign member operation", {modifiers: [{id: "other:1", effectGroup: {kind: "disease", key: "disease:filth fever|phb", operationId: "other"}}]}],
			["empty members", {modifiers: []}],
			["unknown group kind", {group: {kind: "curse", ref: {name: "Filth Fever", source: "PHB"}, key: "curse:filth fever|phb"}}],
			["mismatched key", {group: {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}, key: "disease:mindfire|phb"}}],
			["missing disease marker", {marker: undefined}],
			["unknown argument", {extra: true}],
			["out-of-range cast level", {choice: {castLevel: 10}}],
		]) {
			const id = crypto.randomUUID();
			const json = getApplyRow(id, overrides);
			const error = await insertApplyRow(id, {json, version}).then(() => null, caught => caught);
			expect({label, code: error?.code}).toEqual({label, code: "23514"});
		}
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments,
				resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'effect_group.remove', $4::jsonb, 710002)
		`, [badGroupId, campaign.id, directTarget.id, JSON.stringify({group: filthFever, mechanicsVersion: "hub-effect-mechanics-v1"})]))
			.rejects.toMatchObject({code: "23514"});

		const removeInput = makeInput({actor: coDm, session: coDmSession, operation: getGroupOperation("effect_group.remove")});
		const removed = await store.pCreateStructuredAction(removeInput);
		expect(removed.operation.status).toBe("applied");
		const afterRemove = await readTarget();
		expect(afterRemove.data.conditions).toEqual([]);
		expect(afterRemove.data.namedModifiers).toEqual([]);
		await store.pChangeMemberRole({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: coDmMembership.id,
			role: "player",
			idempotencyKey: crypto.randomUUID(),
		});
		await expect(store.pCreateStructuredAction(removeInput)).rejects.toMatchObject({code: "OPERATION_FORBIDDEN"});
		await store.pArchiveCampaign({
			accountId: dm.id,
			campaignId: campaign.id,
			idempotencyKey: crypto.randomUUID(),
		});
	});

	test("applies DM-direct spell groups and max-of temporary hit points with parity fences", async () => {
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Spell group PostgreSQL ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		coDmMembership = await pJoinCampaign({account: coDm, role: "co_dm"});
		await pJoinCampaign({account: targetOwner});
		await pJoinCampaign({account: sourceOwner, campaignId: campaign.id});
		const createCharacter = async (actor, data) => (await store.pCreateCharacter({
			accountId: actor.id,
			campaignId: campaign.id,
			data: {...data, conditions: []},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const directTarget = await createCharacter(targetOwner, {...getCharacterData({name: "Spell group target"}), ...DERIVED_HP_DATA});
		const handEntered = await createCharacter(sourceOwner, getCharacterData({name: "Hand-entered target", hpCurrent: 14}));
		const makeInput = ({actor, session, commandId = crypto.randomUUID(), operation, targetCharacterId = directTarget.id}) => ({
			accountId: actor.id,
			sessionId: session.id,
			campaignId: campaign.id,
			commandId,
			targetCharacterId,
			operation,
			idempotencyKey: getIdempotency(commandId, {commandId, targetCharacterId, operation}),
		});
		const getSpellOperation = (kind, name, extra = {}) => ({
			kind,
			version: 2,
			arguments: {group: {kind: "spell", ref: {name, source: "XPHB"}}, mechanicsVersion: "hub-effect-mechanics-v1", ...extra},
		});
		const getTempOperation = amount => ({kind: "hp.temp_grant", version: 2, arguments: {amount}});
		const readCharacter = async (id = directTarget.id) => (await pool.query(`SELECT data, revision FROM hub.characters WHERE id = $1`, [id])).rows[0];

		await expect(store.pCreateStructuredAction(makeInput({actor: targetOwner, session: targetSession, operation: getTempOperation(5)})))
			.rejects.toMatchObject({code: "OPERATION_FORBIDDEN"});
		for (const amount of [0, 201, 2.5, "5"]) {
			await expect(store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getTempOperation(amount)})))
				.rejects.toMatchObject({code: "OPERATION_INVALID"});
		}
		await expect(store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getSpellOperation("effect_group.apply", "Aid", {choice: {castLevel: 1}})})))
			.rejects.toMatchObject({code: "OPERATION_INVALID"});

		const handEnteredBefore = await readCharacter(handEntered.id);
		await expect(store.pCreateStructuredAction(makeInput({
			actor: dm,
			session: dmSession,
			targetCharacterId: handEntered.id,
			operation: getSpellOperation("effect_group.apply", "Shield of Faith"),
		}))).rejects.toMatchObject({code: "OPERATION_HP_MAX_NOT_DERIVED", status: 409});
		expect(await readCharacter(handEntered.id)).toEqual(handEnteredBefore);

		const aidInput = makeInput({actor: dm, session: dmSession, operation: getSpellOperation("effect_group.apply", "Aid", {choice: {castLevel: 3}})});
		const [aided, aidReplay] = await Promise.all([store.pCreateStructuredAction(aidInput), store.pCreateStructuredAction(aidInput)]);
		expect(aidReplay).toEqual(aided);
		expect((await readCharacter()).data.hp).toMatchObject({current: 15, max: 20, temp: 0});
		const higherAid = await store.pCreateStructuredAction(makeInput({actor: coDm, session: coDmSession, operation: getSpellOperation("effect_group.apply", "Aid", {choice: {castLevel: 5}})}));
		expect(higherAid.operation.changed).toBe(false);
		expect((await readCharacter()).data.hp).toMatchObject({current: 15, max: 20});

		await store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getSpellOperation("effect_group.apply", "Shield of Faith")}));
		const shielded = await readCharacter();
		expect(shielded.data.conditions).toEqual([]);
		expect(shielded.data.namedModifiers).toEqual(expect.arrayContaining([
			expect.objectContaining({type: "ac", value: 2, effectGroup: expect.objectContaining({kind: "spell", key: "spell:shield of faith|xphb"})}),
			expect.objectContaining({type: "hp", value: 10, effectGroup: expect.objectContaining({kind: "spell", key: "spell:aid|xphb"})}),
		]));

		const grantInput = makeInput({actor: coDm, session: coDmSession, operation: getTempOperation(8)});
		const granted = await store.pCreateStructuredAction(grantInput);
		expect(granted.operation).not.toHaveProperty("changed");
		expect((await readCharacter()).data.hp).toMatchObject({current: 15, max: 20, temp: 8});
		const lowerRevision = (await readCharacter()).revision;
		const lower = await store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getTempOperation(3)}));
		expect(lower.operation.changed).toBe(false);
		expect((await readCharacter()).data.hp.temp).toBe(8);
		expect(Number((await readCharacter()).revision)).toBe(Number(lowerRevision) + 1);
		const grantRow = (await pool.query(`SELECT version, kind, arguments FROM hub.semantic_operations WHERE id = $1`, [granted.operation.operationId])).rows[0];
		expect(grantRow).toEqual({version: 2, kind: "hp.temp_grant", arguments: {amount: 8}});
		await expect(pool.query(`
			INSERT INTO hub.semantic_operations (
				id, campaign_id, target_character_id, status, version, kind, arguments, resulting_character_revision
			) VALUES ($1, $2, $3, 'applied', 2, 'hp.temp_grant', $4::jsonb, 720001)
		`, [crypto.randomUUID(), campaign.id, directTarget.id, JSON.stringify({amount: 201})])).rejects.toMatchObject({code: "23514"});

		const grantEvent = (await pool.query(`SELECT visible_account_ids FROM hub.domain_events WHERE id = $1`, [granted.eventIds[0]])).rows[0];
		expect(grantEvent.visible_account_ids).toEqual(expect.arrayContaining([dm.id, targetOwner.id]));
		expect(grantEvent.visible_account_ids).not.toContain(sourceOwner.id);
		await expect(store.pAcquireCharacterLease({
			accountId: targetOwner.id,
			sessionId: targetSession.id,
			characterId: directTarget.id,
			protocolVersion: "6",
		})).rejects.toMatchObject({code: "PROTOCOL_UPDATE_REQUIRED", status: 426});

		await store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getSpellOperation("effect_group.remove", "Aid")}));
		await store.pCreateStructuredAction(makeInput({actor: dm, session: dmSession, operation: getSpellOperation("effect_group.remove", "Shield of Faith")}));
		const cleared = await readCharacter();
		expect(cleared.data.namedModifiers).toEqual([]);
		expect(cleared.data.hp).toMatchObject({current: 10, max: 10, temp: 8});

		await store.pChangeMemberRole({
			accountId: dm.id,
			campaignId: campaign.id,
			membershipId: coDmMembership.id,
			role: "player",
			idempotencyKey: crypto.randomUUID(),
		});
		await expect(store.pCreateStructuredAction(grantInput)).rejects.toMatchObject({code: "OPERATION_FORBIDDEN"});
		await store.pArchiveCampaign({
			accountId: dm.id,
			campaignId: campaign.id,
			idempotencyKey: crypto.randomUUID(),
		});
	});

	test("publishes live protocol-7 operation events to the owner and DMs but never to a peer", async () => {
		campaign = (await store.pCreateCampaign({
			accountId: dm.id,
			name: `Owner fanout PostgreSQL ${crypto.randomUUID()}`,
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
		coDmMembership = await pJoinCampaign({account: coDm, role: "co_dm"});
		const targetMembership = await pJoinCampaign({account: targetOwner});
		const peerMembership = await pJoinCampaign({account: sourceOwner});
		const ownedTarget = (await store.pCreateCharacter({
			accountId: targetOwner.id,
			campaignId: campaign.id,
			data: {...getCharacterData({name: "Owner fanout target"}), ...DERIVED_HP_DATA, conditions: []},
			schemaVersion: 1,
			clientImportId: crypto.randomUUID(),
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const realtime = new HubRealtime({store});
		const connect = ({account, session, membership, role}) => {
			const socket = new RealtimeTestSocket();
			realtime.addConnection({
				socket,
				account: {id: account.id, displayName: account.displayName},
				session: {id: session.id},
				membership: {id: membership.id, role},
				campaignId: campaign.id,
				protocolVersion: "7",
			});
			socket.sent.length = 0;
			return socket;
		};
		const ownerSocket = connect({account: targetOwner, session: targetSession, membership: targetMembership, role: "player"});
		const peerSocket = connect({account: sourceOwner, session: sourceSession, membership: peerMembership, role: "player"});
		const coDmSocket = connect({account: coDm, session: coDmSession, membership: coDmMembership, role: "co_dm"});

		try {
			const eventIds = [];
			for (const operation of [
				{kind: "named_modifier.add", version: 2, arguments: {modifier: {name: "Live ward", type: "ac", value: 1}}},
				{kind: "effect_group.apply", version: 2, arguments: {group: {kind: "spell", ref: {name: "Shield of Faith", source: "XPHB"}}, mechanicsVersion: "hub-effect-mechanics-v1"}},
				{kind: "hp.temp_grant", version: 2, arguments: {amount: 4}},
			]) {
				const commandId = crypto.randomUUID();
				const applied = await store.pCreateStructuredAction({
					accountId: dm.id,
					sessionId: dmSession.id,
					campaignId: campaign.id,
					commandId,
					targetCharacterId: ownedTarget.id,
					operation,
					idempotencyKey: getIdempotency(commandId, {commandId, targetCharacterId: ownedTarget.id, operation}),
				});
				eventIds.push(...applied.eventIds);
			}
			for (const eventId of eventIds) {
				const row = (await pool.query(`SELECT * FROM hub.domain_events WHERE id = $1`, [eventId])).rows[0];
				await realtime.pPublishEvent({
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
				});
			}

			const getDelivered = socket => socket.sent
				.filter(message => message.type === "event" && message.event.type === "character.operation.applied")
				.map(message => message.event);
			for (const socket of [ownerSocket, coDmSocket]) {
				expect(socket.closed).toEqual([]);
				expect(getDelivered(socket).map(event => event.payload.operation.kind)).toEqual(["named_modifier.add", "effect_group.apply", "hp.temp_grant"]);
				expect(getDelivered(socket).every(event => event.visibleAccountIds === null)).toBe(true);
			}
			expect(peerSocket.closed).toEqual([]);
			expect(getDelivered(peerSocket)).toEqual([]);
			expect(JSON.stringify(peerSocket.sent)).not.toContain("Live ward");
		} finally {
			for (const socket of [ownerSocket, peerSocket, coDmSocket]) if (socket.readyState === 1) socket.close(1000, "test complete");
			await store.pArchiveCampaign({
				accountId: dm.id,
				campaignId: campaign.id,
				idempotencyKey: crypto.randomUUID(),
			});
		}
	});

	test("holds named-modifier fanout authority through a concurrent co-DM demotion", async () => {
		await pWithNamedModifierRealtimeFixture("Named modifier role race", {}, async ({fixture, scope}) =>
			pAssertNamedModifierPublicationSerializesWith(fixture, ({campaign: targetCampaign, membership}) =>
				scope.store.pChangeMemberRole({
					accountId: dm.id,
					campaignId: targetCampaign.id,
					membershipId: membership.id,
					role: "player",
					idempotencyKey: crypto.randomUUID(),
				}), scope));
	});

	test.each(["owner-patch-first", "publication-first"])(
		"serializes named-modifier publication with an owner carry PATCH (%s)",
		async order => {
			await pWithNamedModifierRealtimeFixture(`Named modifier ${order}`, {isIncludeCarry: true}, async ({fixture, scope}) => {
				const sequence = [];
				const tasks = [];
				const eventId = crypto.randomUUID();
				const ownerPatchGate = pCreateGate();
				const publicationGate = pCreateGate();
				const ownerPatchAtRulesLock = pCreateGate();
				const publicationAtSerializationAttempt = pCreateGate();
				const publicationSerializationAcquired = pCreateGate();
				const ownerPatchAtSerializationAttempt = pCreateGate();
				scope.registerGate(ownerPatchGate.resolve);
				scope.registerGate(publicationGate.resolve);
				const lease = await scope.store.pAcquireCharacterLease({
					accountId: targetOwner.id,
					sessionId: targetSession.id,
					characterId: fixture.character.id,
					protocolVersion: "7",
				});
				const socket = new RealtimeTestSocket();
				const originalSend = socket.send.bind(socket);
				socket.send = message => {
					const parsed = JSON.parse(message);
					if (parsed.type === "event" && parsed.event?.id === eventId) sequence.push("event-sent");
					originalSend(message);
				};
				const realtime = new HubRealtime({store: scope.store});
				realtime.addConnection({
					socket,
					account: {id: coDm.id, displayName: coDm.displayName},
					session: {id: scope.coDmSession.id},
					membership: {id: fixture.membership.id, role: "co_dm"},
					campaignId: fixture.campaign.id,
					protocolVersion: "7",
				});

				let isPublicationSerializationAcquired = false;
				scope.setQueryHandler(async (_client, args, pQuery) => {
					const sql = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
					if (order === "owner-patch-first" && sql.includes("FOR UPDATE OF c")) {
						ownerPatchAtRulesLock.resolve();
						await ownerPatchGate.promise;
					}
					if (sql.includes("pg_advisory_xact_lock_shared(hashtextextended($1, 6))")) {
						if (order === "owner-patch-first") publicationAtSerializationAttempt.resolve();
						const result = await pQuery();
						if (order === "publication-first") {
							isPublicationSerializationAcquired = true;
							publicationSerializationAcquired.resolve();
						}
						return result;
					}
					if (order === "publication-first" && sql.includes("pg_advisory_xact_lock(hashtextextended($1, 6))")) {
						ownerPatchAtSerializationAttempt.resolve();
					}
					if (order === "publication-first" && sql.includes("FROM hub.campaigns") && sql.includes("FOR SHARE")) {
						if (!isPublicationSerializationAcquired) {
							throw new Error("Publication reached the campaign row without its shared serialization lock.");
						}
						await publicationGate.promise;
					}
					return pQuery();
				});
				const trackTask = (name, fn) => {
					const task = scope.trackTask(name, fn);
					tasks.push(task);
					return task;
				};
				const waitForStage = async (gate, label) => {
					const waitables = [
						gate.promise.then(() => ({kind: "gate"})),
						...tasks.map(task => task.then(outcome => ({kind: "task", outcome}))),
					];
					const result = await scope.waitForStage(Promise.race(waitables), label);
					if (result.kind === "gate") return;
					if (result.outcome.status === "rejected") throw result.outcome.error;
					throw new Error(`${result.outcome.name} settled before ${label}.`);
				};
				const launchOwnerPatch = () => trackTask("Owner PATCH", async () => {
					const result = await scope.store.pPatchCharacter({
						accountId: targetOwner.id,
						sessionId: targetSession.id,
						characterId: fixture.character.id,
						baseRevision: fixture.character.revision,
						leaseEpoch: lease.epoch,
						idempotencyKey: crypto.randomUUID(),
						protocolVersion: "7",
						patches: [
							{op: "replace", path: "/name", value: "Owner save completed"},
							{op: "replace", path: "/carry", value: fixture.character.data.carry},
						],
					});
					sequence.push("patch-complete");
					return result;
				});
				const launchPublication = () => trackTask("HubRealtime publication", () => realtime.pPublishEvent({
					id: eventId,
					sequence: 1,
					campaignId: fixture.campaign.id,
					aggregateType: "character",
					aggregateId: fixture.character.id,
					visibility: "all_members",
					type: "character.operation.applied",
					payload: {operation: {version: 2, kind: "named_modifier.add"}},
				}));

				try {
					if (order === "owner-patch-first") {
						launchOwnerPatch();
						await waitForStage(ownerPatchAtRulesLock, "the owner carry/rules lock request");
						launchPublication();
						await waitForStage(publicationAtSerializationAttempt, "the publication serialization request");
						ownerPatchGate.resolve();
					} else {
						launchPublication();
						await waitForStage(publicationSerializationAcquired, "the acquired publication serialization lock");
						launchOwnerPatch();
						await waitForStage(ownerPatchAtSerializationAttempt, "the owner serialization request");
						publicationGate.resolve();
					}

					const outcomes = await scope.waitForStage(Promise.all(tasks), "owner PATCH/publication completion");
					const taskFailure = outcomes.find(outcome => outcome.status === "rejected");
					if (taskFailure) throw taskFailure.error;
					expect(socket.sent).toContainEqual(expect.objectContaining({type: "event", event: expect.objectContaining({id: eventId})}));
					const patchIndex = sequence.indexOf("patch-complete");
					const eventIndex = sequence.indexOf("event-sent");
					expect(patchIndex).toBeGreaterThanOrEqual(0);
					expect(eventIndex).toBeGreaterThanOrEqual(0);
					if (order === "owner-patch-first") expect(patchIndex).toBeLessThan(eventIndex);
					else expect(eventIndex).toBeLessThan(patchIndex);
				} finally {
					ownerPatchGate.resolve();
					publicationGate.resolve();
					socket.close();
				}
			});
		},
	);

	test("holds named-modifier fanout authority through concurrent co-DM removal", async () => {
		await pWithNamedModifierRealtimeFixture("Named modifier removal race", {}, async ({fixture, scope}) =>
			pAssertNamedModifierPublicationSerializesWith(fixture, ({campaign: targetCampaign, membership}) =>
				scope.store.pRemoveMember({
					accountId: dm.id,
					campaignId: targetCampaign.id,
					membershipId: membership.id,
					idempotencyKey: crypto.randomUUID(),
				}), scope));
	});

	test("holds named-modifier fanout authority through concurrent session revocation", async () => {
		await pWithNamedModifierRealtimeFixture("Named modifier session race", {}, async ({fixture, scope, coDmSession: scopedSession}) =>
			pAssertNamedModifierPublicationSerializesWith(
				fixture,
				() => scope.store.pRevokeSession({sessionId: scopedSession.id}),
				scope,
				"UPDATE hub.sessions",
			));
	});

	test("suppresses named-modifier fanout when co-DM demotion commits during viewer lookup", async () => {
		await pWithNamedModifierRealtimeFixture("Named modifier reader-first role race", {}, async ({fixture, scope}) =>
			pAssertNamedModifierReaderFirstChangeSuppressesPublication(
				fixture,
				({campaign: targetCampaign, membership}) => scope.store.pChangeMemberRole({
					accountId: dm.id,
					campaignId: targetCampaign.id,
					membershipId: membership.id,
					role: "player",
					idempotencyKey: crypto.randomUUID(),
				}),
				scope,
			));
	});

	test("suppresses named-modifier fanout when co-DM removal commits during viewer lookup", async () => {
		await pWithNamedModifierRealtimeFixture("Named modifier reader-first removal race", {}, async ({fixture, scope}) =>
			pAssertNamedModifierReaderFirstChangeSuppressesPublication(
				fixture,
				({campaign: targetCampaign, membership}) => scope.store.pRemoveMember({
					accountId: dm.id,
					campaignId: targetCampaign.id,
					membershipId: membership.id,
					idempotencyKey: crypto.randomUUID(),
				}),
				scope,
			));
	});

	test("cancels and settles active owned SQL after a stage failure", async () => {
		const stageFailure = new Error("Injected failure after observing active owned SQL.");
		let scopeAfterCleanup;
		let activeQuery;
		let activeQueryOutcome;
		await expect(pWithNamedModifierRealtimeFixture("Named modifier failed query cleanup", {}, async ({scope}) => {
			scopeAfterCleanup = scope;
			const client = await scope.pool.connect();
			await client.query("SET statement_timeout TO 0");
			const marker = "named_modifier_inflight_cancel";
			activeQueryOutcome = scope.trackTask("In-flight owned PostgreSQL query", () => client.query(`SELECT pg_sleep(3) /* ${marker} */`));
			scope.expectCloseTaskRejection(activeQueryOutcome, scope.closeError);
			const observeActiveQuery = async () => {
				while (!scope.isClosed && Date.now() < scope.workDeadline - 200) {
					const {rows} = await scope.pool.query(
						"SELECT state, query FROM pg_stat_activity WHERE pid = $1",
						[client.processID],
					);
					const activity = rows[0];
					if (activity?.state === "active" && activity.query?.includes(marker)) {
						activeQuery = activity;
						return;
					}
					await new Promise(resolve => setTimeout(resolve, 15));
				}
				throw new Error("The owned PostgreSQL query never became active before the work deadline.");
			};
			await scope.waitForStage(observeActiveQuery(), "active owned PostgreSQL query");
			throw stageFailure;
		})).rejects.toBe(stageFailure);
		const activeOutcome = await activeQueryOutcome;
		expect(activeQuery).toMatchObject({state: "active"});
		expect(activeQuery.query).toContain("named_modifier_inflight_cancel");
		expect(activeOutcome).toMatchObject({status: "rejected", error: scopeAfterCleanup.closeError});
		expect(scopeAfterCleanup.cleanupStatus).toMatchObject({
			ownedTasksSettled: true,
			pendingAcquisitions: 0,
			ownedClients: 0,
			archiveAttempted: true,
			archiveCompleted: true,
			poolEndAttempted: true,
			poolEndCompleted: true,
		});
		await expect(pool.query("SELECT 1 AS healthy")).resolves.toMatchObject({rows: [{healthy: 1}]});
	});

	test("fences and settles a queued owned PostgreSQL acquisition during cleanup", async () => {
		const stageFailure = new Error("Injected failure with an owned acquisition queued.");
		let scopeAfterCleanup;
		let queuedTask;
		const fixtureTask = pWithNamedModifierRealtimeFixture(
			"Named modifier late acquisition cleanup",
			{maxPoolClients: 1},
			async ({scope}) => {
				scopeAfterCleanup = scope;
				await scope.pool.connect();
				const queuedAcquisition = scope.pool.connect();
				expect(scope.pendingAcquisitionCount).toBe(1);
				queuedTask = scope.trackTask("Queued owned PostgreSQL acquisition", async () => {
					const client = await queuedAcquisition;
					try {
						await client.query("SELECT 1");
					} finally {
						client.release();
					}
				});
				scope.expectCloseTaskRejection(queuedTask, scope.closeError);
				throw stageFailure;
			},
		);
		await expect(fixtureTask).rejects.toBe(stageFailure);
		const queuedOutcome = await queuedTask;
		expect(queuedOutcome).toMatchObject({status: "rejected", error: scopeAfterCleanup.closeError});
		expect(scopeAfterCleanup.cleanupStatus).toMatchObject({
			ownedTasksSettled: true,
			pendingAcquisitions: 0,
			ownedClients: 0,
			archiveAttempted: true,
			archiveCompleted: true,
			poolEndAttempted: true,
			poolEndCompleted: true,
		});
		await expect(pool.query("SELECT 1 AS healthy")).resolves.toMatchObject({rows: [{healthy: 1}]});
	});

	test("forwards errors emitted by an idle client in the dedicated pool", async () => {
		let scopeAfterCleanup;
		let checkedOutError;
		let idlePoolError;
		let forwardedIdlePoolError;
		await pWithNamedModifierRealtimeFixture("Named modifier owned client error forwarding", {}, async ({scope}) => {
			scopeAfterCleanup = scope;
			const killer = await scope.pool.connect();
			const checkedOutTarget = await scope.pool.connect();
			const idleTarget = await scope.pool.connect();
			const {rows: [{pid: checkedOutPid}]} = await checkedOutTarget.query("SELECT pg_backend_pid() AS pid");
			const {rows: [{pid: idlePid}]} = await idleTarget.query("SELECT pg_backend_pid() AS pid");
			const checkedOutClientError = scope.expectNativeError("client", checkedOutPid);
			const idlePoolErrorGate = scope.expectNativeError("pool", idlePid);
			const forwardedIdlePoolErrorGate = pCreateGate();
			scope.pool.on("error", (error, client) => {
				if (client?.processID === idlePid) {
					forwardedIdlePoolError = {error, processId: client.processID};
					forwardedIdlePoolErrorGate.resolve(forwardedIdlePoolError);
				}
			});
			idleTarget.release();
			const termination = await killer.query("SELECT pg_terminate_backend($1) AS checked_out, pg_terminate_backend($2) AS idle", [checkedOutPid, idlePid]);
			expect(termination.rows[0]).toEqual({checked_out: true, idle: true});
			[checkedOutError, idlePoolError] = await Promise.all([
				scope.waitForStage(checkedOutClientError, "the checked-out-client error event"),
				scope.waitForStage(idlePoolErrorGate, "the owned idle-client error event"),
			]);
			await scope.waitForStage(forwardedIdlePoolErrorGate.promise, "the forwarded native idle-pool error event");
			checkedOutTarget.release();
			killer.release();
		});
		expect(checkedOutError).toMatchObject({channel: "client", processId: expect.any(Number), expected: true});
		expect(idlePoolError).toMatchObject({channel: "pool", processId: expect.any(Number), expected: true});
		expect(forwardedIdlePoolError).toMatchObject({
			error: idlePoolError.error,
			processId: idlePoolError.processId,
		});
		expect(scopeAfterCleanup.isClosed).toBe(true);
		expect(scopeAfterCleanup.cleanupStatus).toMatchObject({
			pendingAcquisitions: 0,
			ownedClients: 0,
			archiveCompleted: true,
			poolEndCompleted: true,
		});
	});
});
