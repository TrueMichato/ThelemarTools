import "./setup.js";
import {jest} from "@jest/globals";
import {
	CHARACTER_REALTIME_ACCESS_END_CAUSES,
	CharacterSheetRealtimeCoordinator,
} from "../../../js/charactersheet/charactersheet-realtime.js";
import {HubRealtimeClient} from "../../../js/hub/hub-realtime-client.js";

const pFlush = () => new Promise(resolve => setImmediate(resolve));

class FakeRealtimeClient {
	constructor () {
		this.listeners = new Map();
		this.pConnect = jest.fn(async () => {});
		this.suspend = jest.fn();
		this.close = jest.fn();
	}

	on (type, listener) {
		const listeners = this.listeners.get(type) || new Set();
		listeners.add(listener);
		this.listeners.set(type, listeners);
		return () => listeners.delete(listener);
	}

	emit (type, value) {
		for (const listener of this.listeners.get(type) || []) listener(value);
	}
}

const makeRepository = ({isOwnerWriteContext = true} = {}) => ({
	pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => Promise.resolve().then(fnDeliver)),
	isCharacterOwnerWriteContext: jest.fn(() => isOwnerWriteContext),
});

const makeCoordinator = ({campaignId = "campaign-1", isAuthenticated = true, repository = makeRepository()} = {}) => {
	const clients = [];
	const coordinator = new CharacterSheetRealtimeCoordinator({
		campaignId,
		isAuthenticated,
		repository,
		fnCreateRealtimeClient: () => {
			const client = new FakeRealtimeClient();
			clients.push(client);
			return client;
		},
	});
	return {clients, coordinator, repository};
};

const makeAppliedEvent = ({
	id = "event-applied",
	operationId = "operation-1",
	sequence = 7,
	targetCharacterId = "character-1",
} = {}) => ({
	id,
	campaignId: "campaign-1",
	sequence,
	type: "character.operation.applied",
	aggregateType: "character",
	aggregateId: targetCharacterId,
	aggregateRevision: 4,
	payload: {
		operation: {
			operationId,
			kind: "hp.adjust",
			version: 1,
			targetCharacterId,
			arguments: {amount: -3},
		},
		resultingCharacterRevision: 4,
	},
});

const makeLifecycleEvent = ({
	id,
	operationId = "operation-1",
	sequence,
	status,
	targetCharacterId = "character-1",
} = {}) => ({
	id,
	campaignId: "campaign-1",
	sequence,
	type: `character.operation.${status}`,
	aggregateType: "semantic_operation",
	aggregateId: operationId,
	payload: {
		operationId,
		targetCharacterId,
		status,
		...(status === "proposed"
			? {
				sourceDisplaySnapshot: {identity: {name: "Aster"}},
				targetDisplaySnapshot: {identity: {name: "Mira"}},
				effectDisplaySnapshot: {label: "Lay on Hands"},
				effectOutcomeLabel: "Restore 3 hit points",
				expiresAt: "2030-01-01T00:00:00.000Z",
			}
			: {
				reason: "closed",
				sourceDisplaySnapshot: {identity: {name: "Aster"}},
				targetDisplaySnapshot: {identity: {name: "Mira"}},
				effectDisplaySnapshot: {label: "Lay on Hands"},
			}),
	},
});

describe("Character Sheet realtime coordinator", () => {
	it.each(["character.projection.invalidated", "character.archived", "rules.activated", "brew.activated", "brew.deactivated"])("conceals targeting synchronously on %s while document delivery is queued behind a save", type => {
		const queued = [];
		const repository = {pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => { queued.push(fnDeliver); return new Promise(() => {}); })};
		const {coordinator, clients} = makeCoordinator({repository});
		const conceal = jest.fn();
		coordinator.on("targetingInvalidated", conceal);
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("event", {
			id: "authority-changed",
			campaignId: "campaign-1",
			sequence: 40,
			type,
			aggregateType: type === "rules.activated" ? "rules_version" : "character",
			aggregateId: "other-candidate",
		});
		expect(conceal).toHaveBeenCalledTimes(1);
		expect(conceal).toHaveBeenCalledWith(expect.objectContaining({campaignId: "campaign-1", type}));
		expect(queued.length).toBeGreaterThan(0);
	});

	it("delivers only the current owner's rolls even when covered by a character baseline", async () => {
		const {coordinator, clients} = makeCoordinator();
		const received = [];
		coordinator.on("rollLogged", event => received.push(event));
		coordinator.attach({characterId: "character-1", membershipRole: "player"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 30},
			membership: {role: "player", accountId: "owner"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2, operationWatermark: 30}],
		});
		const roll = {
			id: "roll-own",
			campaignId: "campaign-1",
			sequence: 20,
			type: "roll.logged",
			actorAccountId: "owner",
			aggregateType: "character",
			aggregateId: "character-1",
			payload: {total: 17},
		};
		clients[0].emit("event", roll);
		clients[0].emit("event", {...roll, id: "roll-dm", actorAccountId: "dm"});
		clients[0].emit("event", {...roll, id: "roll-other-character", aggregateId: "character-2"});
		await pFlush();
		expect(received).toEqual([roll]);
	});
	it.each([
		{campaignId: null, isAuthenticated: true},
		{campaignId: "campaign-1", isAuthenticated: false},
	])("does not subscribe outside an authenticated campaign context", options => {
		const {clients, coordinator} = makeCoordinator(options);

		expect(coordinator.attach({characterId: "character-1"})).toBe(false);
		expect(clients).toHaveLength(0);
	});

	it("delivers cursor and invalidation metadata for only the open character", async () => {
		const {clients, coordinator} = makeCoordinator();
		const cursors = [];
		const contextChanges = [];
		const invalidations = [];
		const membershipChanges = [];
		coordinator.on("cursor", value => cursors.push(value));
		coordinator.on("campaignContextChanged", value => contextChanges.push(value));
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.on("projectionInvalidated", value => invalidations.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 12},
			campaign: {
				activeRulesVersionId: "rules-1",
				activeBrewBundleVersionId: null,
			},
			membership: {role: "player"},
			characterRefs: [
				{id: "other", revision: 9, projectionRevision: 5, operationWatermark: 8},
				{id: "character-1", revision: 4, projectionRevision: 2, operationWatermark: 10},
			],
		});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 12},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2, operationWatermark: 10}],
		});
		clients[0].emit("event", {
			id: "invalidation-current",
			campaignId: "campaign-1",
			sequence: 13,
			type: "character.projection.invalidated",
			aggregateType: "character",
			aggregateId: "character-1",
			aggregateRevision: 4,
			payload: {projectionRevision: 3},
		});
		clients[0].emit("event", {
			id: "invalidation-other",
			campaignId: "campaign-1",
			sequence: 14,
			type: "character.projection.invalidated",
			aggregateType: "character",
			aggregateId: "other",
			aggregateRevision: 9,
			payload: {projectionRevision: 6},
		});
		clients[0].emit("event", {
			id: "invalidation-campaign",
			campaignId: "campaign-1",
			sequence: 15,
			type: "character.projection.invalidated",
			aggregateType: "campaign",
			aggregateId: "campaign-1",
			aggregateRevision: null,
			payload: {},
		});
		await pFlush();

		expect(cursors).toEqual([{
			campaignId: "campaign-1",
			characterId: "character-1",
			lastSequence: 12,
			revision: 4,
			projectionRevision: 2,
			operationWatermark: 10,
		}]);
		expect(contextChanges).toEqual([{
			type: "campaign.cursor",
			campaignId: "campaign-1",
			sequence: 12,
			rulesVersionId: "rules-1",
			brewBundleVersionId: null,
		}]);
		expect(membershipChanges).toEqual([{
			campaignId: "campaign-1",
			sequence: 12,
			source: "cursor",
			role: "player",
		}]);
		expect(invalidations).toEqual([
			expect.objectContaining({
				source: "cursor",
				characterId: "character-1",
				operationWatermark: 10,
			}),
			{
				source: "event",
				eventId: "invalidation-current",
				campaignId: "campaign-1",
				characterId: "character-1",
				sequence: 13,
				revision: 4,
				projectionRevision: 3,
			},
			{
				source: "event",
				eventId: "invalidation-campaign",
				campaignId: "campaign-1",
				characterId: "character-1",
				sequence: 15,
				revision: null,
				projectionRevision: undefined,
				scope: "campaign",
				isOwnEcho: false,
			},
		]);
	});

	it("does not invalidate membership when the initial cursor confirms the attached context role", async () => {
		const {clients, coordinator} = makeCoordinator();
		const membershipChanges = [];
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.attach({characterId: "character-1", membershipRole: "player"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 12},
			membership: {role: "player"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2}],
		});
		await pFlush();

		expect(membershipChanges).toEqual([]);
	});

	it("still invalidates membership when the initial cursor supersedes the attached context role", async () => {
		const {clients, coordinator} = makeCoordinator();
		const membershipChanges = [];
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.attach({characterId: "character-1", membershipRole: "player"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 12},
			membership: {role: "spectator"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2}],
		});
		await pFlush();

		expect(membershipChanges).toEqual([{
			campaignId: "campaign-1",
			sequence: 12,
			source: "cursor",
			role: "spectator",
		}]);
	});

	it("notifies consumers to refetch authority after live membership role changes", async () => {
		const {clients, coordinator} = makeCoordinator();
		const membershipChanges = [];
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.attach({characterId: "character-1", membershipRole: "player"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 17},
			membership: {accountId: "viewer-account", role: "player"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2}],
		});
		await pFlush();

		clients[0].emit("event", {
			id: "role-change",
			campaignId: "campaign-1",
			sequence: 18,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "opaque-membership",
			payload: {accountId: "viewer-account", role: "spectator"},
		});
		await pFlush();

		expect(membershipChanges).toEqual([{
			eventId: "role-change",
			campaignId: "campaign-1",
			sequence: 18,
			source: "event",
		}]);
	});

	it("does not invalidate the open character when another member changes roles", async () => {
		const {clients, coordinator} = makeCoordinator();
		const membershipChanges = [];
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.attach({characterId: "character-1", membershipRole: "player"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 17},
			membership: {accountId: "viewer-account", role: "player"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2}],
		});
		await pFlush();

		clients[0].emit("event", {
			id: "other-role-change",
			campaignId: "campaign-1",
			sequence: 18,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "other-membership",
			payload: {accountId: "other-account", role: "co_dm"},
		});
		await pFlush();

		expect(membershipChanges).toEqual([]);
	});

	it("preserves the difference between an absent watermark and authoritative zero", async () => {
		const {clients, coordinator} = makeCoordinator();
		const cursors = [];
		coordinator.on("cursor", value => cursors.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 1},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1}],
		});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 1},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1, operationWatermark: 0}],
		});
		await pFlush();

		expect(cursors).toHaveLength(2);
		expect(cursors[0]).not.toHaveProperty("operationWatermark");
		expect(cursors[1].operationWatermark).toBe(0);
	});

	it("classifies cursor-only document revisions without consuming semantic-operation revisions", async () => {
		const {clients, coordinator} = makeCoordinator();
		const invalidations = [];
		coordinator.on("projectionInvalidated", value => invalidations.push(value));
		coordinator.attach({characterId: "character-1"});
		const emitCursor = ({lastSequence, revision, projectionRevision, operationWatermark}) => clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence},
			characterRefs: [{id: "character-1", revision, projectionRevision, operationWatermark}],
		});

		emitCursor({lastSequence: 4, revision: 1, projectionRevision: 1, operationWatermark: 0});
		emitCursor({lastSequence: 5, revision: 2, projectionRevision: 2, operationWatermark: 0});
		emitCursor({lastSequence: 6, revision: 3, projectionRevision: 3, operationWatermark: 6});
		await pFlush();

		expect(invalidations.map(({isCharacterDocumentChanged}) => isCharacterDocumentChanged)).toEqual([
			false,
			true,
			false,
		]);
	});

	it("forwards brew activation identity for context replay deduplication", async () => {
		const {clients, coordinator} = makeCoordinator();
		const changes = [];
		coordinator.on("campaignContextChanged", value => changes.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: "event-brew.activated",
			campaignId: "campaign-1",
			sequence: 4,
			type: "brew.activated",
			aggregateType: "brew_bundle_version",
			aggregateId: "active-brew.activated",
			payload: {version: 1},
		});
		await pFlush();

		expect(changes).toEqual([{
			eventId: "event-brew.activated",
			campaignId: "campaign-1",
			sequence: 4,
			type: "brew.activated",
			aggregateId: "active-brew.activated",
		}]);
	});

	it("forwards campaign homebrew removal as a campaign context change", async () => {
		const {clients, coordinator} = makeCoordinator();
		const changes = [];
		coordinator.on("campaignContextChanged", value => changes.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: "event-brew.deactivated",
			campaignId: "campaign-1",
			sequence: 5,
			type: "brew.deactivated",
			aggregateType: "brew_bundle_version",
			aggregateId: "removed-brew",
			payload: {version: 1},
		});
		await pFlush();

		expect(changes).toEqual([{
			eventId: "event-brew.deactivated",
			campaignId: "campaign-1",
			sequence: 5,
			type: "brew.deactivated",
			aggregateId: "removed-brew",
		}]);
	});

	it("routes rules activation through the version-fenced rules refresh", async () => {
		const {clients, coordinator} = makeCoordinator();
		const changes = [];
		coordinator.on("rulesChanged", value => changes.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: "event-rules.activated",
			campaignId: "campaign-1",
			sequence: 4,
			type: "rules.activated",
			aggregateType: "rules_version",
			aggregateId: "active-rules.activated",
			payload: {version: 1},
		});
		await pFlush();

		expect(changes).toEqual([{
			campaignId: "campaign-1",
			rulesVersionId: "active-rules.activated",
			sequence: 4,
		}]);
	});

	it("delivers already-replayed operations before a missing character ref tears down the sheet", async () => {
		const {clients, coordinator} = makeCoordinator();
		const delivered = [];
		const states = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 8},
			characterRefs: [],
		});
		clients[0].emit("event", makeAppliedEvent({sequence: 7}));
		await pFlush();

		expect(delivered).toEqual([expect.objectContaining({eventId: "event-applied"})]);
		expect(clients[0].close).toHaveBeenCalledTimes(1);
		expect(states).toContainEqual({
			state: "closed",
			reason: "Character is no longer available in this campaign.",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CHARACTER,
		});
	});

	it.each(["character.archived", "character.moved_out"])("tears down on a remote %s event", async type => {
		const {clients, coordinator} = makeCoordinator();
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: `event-${type}`,
			campaignId: "campaign-1",
			sequence: 9,
			type,
			aggregateType: "character",
			aggregateId: "character-1",
		});
		await pFlush();

		expect(clients[0].close).toHaveBeenCalledTimes(1);
		expect(states).toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CHARACTER,
		}));
	});

	it("keeps a currently authorized DM truth view through cursor-covered demotion and promotion replay", async () => {
		const repository = {
			...makeRepository(),
			isCharacterReadOnly: jest.fn(() => true),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const membershipChanges = [];
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.on("membershipChanged", value => membershipChanges.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 10},
			membership: {accountId: "dm-account", role: "co_dm"},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1}],
		});

		clients[0].emit("event", {
			id: "event-role-demoted",
			campaignId: "campaign-1",
			sequence: 8,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "membership-1",
			payload: {accountId: "dm-account", role: "player"},
		});
		clients[0].emit("event", {
			id: "event-role-promoted",
			campaignId: "campaign-1",
			sequence: 10,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "membership-1",
			payload: {accountId: "dm-account", role: "co_dm"},
		});
		await pFlush();

		expect(clients[0].close).not.toHaveBeenCalled();
		expect(states).not.toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
		}));
		expect(membershipChanges).toEqual([{
			campaignId: "campaign-1",
			sequence: 10,
			source: "cursor",
			role: "co_dm",
		}]);
	});

	it("tears down a DM truth view when the authoritative cursor says the viewer is no longer a DM", async () => {
		const repository = {
			...makeRepository(),
			isCharacterReadOnly: jest.fn(() => true),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 8},
			membership: {accountId: "dm-account", role: "player"},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1}],
		});
		await pFlush();

		expect(repository.isCharacterReadOnly).toHaveBeenCalledWith({characterId: "character-1"});
		expect(states).toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
		}));
	});

	it("tears down a DM truth view when a live demotion is newer than the authoritative cursor", async () => {
		const repository = {
			...makeRepository(),
			isCharacterReadOnly: jest.fn(() => true),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 8},
			membership: {accountId: "dm-account", role: "dm"},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1}],
		});

		clients[0].emit("event", {
			id: "event-role-change",
			campaignId: "campaign-1",
			sequence: 9,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "membership-1",
			payload: {accountId: "dm-account", role: "player"},
		});
		await pFlush();

		expect(repository.isCharacterReadOnly).toHaveBeenCalledWith({characterId: "character-1"});
		expect(states).toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
		}));
	});

	it("reports a malformed authority cursor instead of treating covered role history as live", async () => {
		const repository = {
			...makeRepository(),
			isCharacterReadOnly: jest.fn(() => true),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const deliveryErrors = [];
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.on("deliveryError", value => deliveryErrors.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: "8"},
			membership: {accountId: "dm-account", role: "dm"},
			characterRefs: [{id: "character-1", revision: 1, projectionRevision: 1}],
		});
		clients[0].emit("event", {
			id: "event-role-change",
			campaignId: "campaign-1",
			sequence: 7,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "membership-1",
			payload: {accountId: "dm-account", role: "player"},
		});
		await pFlush();

		expect(deliveryErrors).toEqual([{
			characterId: "character-1",
			deliveryType: "cursor",
			sequence: 0,
		}]);
		expect(states).toContainEqual({
			state: "unavailable",
			reason: "Realtime cursor baseline is invalid.",
		});
		expect(states).not.toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
		}));
		expect(clients[0].close).not.toHaveBeenCalled();
	});

	it("prioritizes authoritative DM role loss over a missing character ref", async () => {
		const repository = {
			...makeRepository(),
			isCharacterReadOnly: jest.fn(() => true),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 9},
			membership: {accountId: "dm-account", role: "player"},
			characterRefs: [],
		});
		clients[0].emit("event", {
			id: "event-role-change",
			campaignId: "campaign-1",
			sequence: 9,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "membership-1",
			payload: {accountId: "dm-account", role: "player"},
		});
		await pFlush();

		expect(states).toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
		}));
	});

	it("tears down the open character when the campaign is archived", async () => {
		const {clients, coordinator} = makeCoordinator();
		const states = [];
		coordinator.on("connectionState", value => states.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: "event-campaign-archived",
			campaignId: "campaign-1",
			sequence: 9,
			type: "campaign.archived",
			aggregateType: "campaign",
			aggregateId: "campaign-1",
			payload: {},
		});
		await pFlush();

		expect(states).toContainEqual(expect.objectContaining({
			state: "closed",
			isCharacterAccessEnded: true,
			accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CAMPAIGN,
		}));
	});

	it("suspends and resumes the same client without resetting its delivery generation", async () => {
		const {clients, coordinator} = makeCoordinator();
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		expect(coordinator.suspend()).toBe(true);
		expect(clients[0].suspend).toHaveBeenCalledTimes(1);
		expect(clients[0].close).not.toHaveBeenCalled();
		expect(coordinator.resume()).toBe(true);
		expect(clients[0].pConnect).toHaveBeenCalledTimes(2);
		clients[0].emit("event", makeAppliedEvent());
		await pFlush();

		expect(clients).toHaveLength(1);
		expect(delivered).toHaveLength(1);
	});

	it("delivers the exact lifecycle allowlist and dedupes each operation state", async () => {
		const {clients, coordinator} = makeCoordinator();
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", makeLifecycleEvent({id: "p", sequence: 1, status: "proposed"}));
		clients[0].emit("event", {
			...makeAppliedEvent({sequence: 2}),
			actorAccountId: "private-actor",
			payload: {
				...makeAppliedEvent({sequence: 2}).payload,
				sourceCharacterId: "must-not-pass",
				hiddenTruth: {hp: 1},
			},
		});
		clients[0].emit("event", makeLifecycleEvent({id: "r", sequence: 3, status: "rejected"}));
		clients[0].emit("event", makeLifecycleEvent({id: "c", sequence: 4, status: "cancelled"}));
		clients[0].emit("event", makeLifecycleEvent({id: "x", sequence: 5, status: "expired"}));
		clients[0].emit("event", makeLifecycleEvent({id: "duplicate-proposed", sequence: 6, status: "proposed"}));
		clients[0].emit("event", {...makeAppliedEvent({targetCharacterId: "other"}), id: "other"});
		clients[0].emit("event", {
			...makeLifecycleEvent({id: "unsupported", sequence: 8, status: "accepted"}),
			type: "character.operation.accepted",
		});
		await pFlush();

		expect(delivered.map(it => it.type)).toEqual([
			"character.operation.proposed",
			"character.operation.applied",
			"character.operation.rejected",
			"character.operation.cancelled",
			"character.operation.expired",
		]);
		expect(delivered[1]).toEqual(expect.objectContaining({
			operationId: "operation-1",
			targetCharacterId: "character-1",
			status: "applied",
			payload: expect.objectContaining({resultingCharacterRevision: 4}),
		}));
		expect(delivered[1].payload.operation).toEqual({
			operationId: "operation-1",
			kind: "__unsupported_semantic_operation__",
			targetCharacterId: "character-1",
			arguments: {},
		});
		expect(delivered[1]).not.toHaveProperty("actorAccountId");
		expect(delivered[1].payload).not.toHaveProperty("sourceCharacterId");
		expect(delivered[1].payload).not.toHaveProperty("hiddenTruth");
		expect(delivered[0].payload).toEqual({
			actionId: "operation-1",
			status: "proposed",
			expiresAt: "2030-01-01T00:00:00.000Z",
			presentation: {
				sourceName: "Aster",
				effectLabel: "Lay on Hands",
				outcomeLabel: "Restore 3 hit points",
			},
			capabilities: {canApprove: true, canReject: true},
		});
		expect(delivered[0].payload).not.toHaveProperty("targetCharacterId");
	});

	it.each([
		["missing", null],
		["read-only", false],
	])("does not route an unsupported applied operation without %s owner context", async (_label, isOwnerWriteContext) => {
		const repository = isOwnerWriteContext == null
			? {pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => Promise.resolve().then(fnDeliver))}
			: makeRepository({isOwnerWriteContext});
		const {clients, coordinator} = makeCoordinator({repository});
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", makeAppliedEvent());
		await pFlush();

		expect(delivered).toEqual([]);
	});

	it("rechecks owner context at queued delivery and allows recovery after access returns", async () => {
		let isOwnerWriteContext = true;
		const queued = [];
		const repository = {
			isCharacterOwnerWriteContext: jest.fn(() => isOwnerWriteContext),
			pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => {
				queued.push(fnDeliver);
				return new Promise(() => {});
			}),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", makeAppliedEvent({id: "held-unknown"}));
		expect(queued).toHaveLength(1);
		isOwnerWriteContext = false;
		await queued.shift()();
		expect(delivered).toEqual([]);

		isOwnerWriteContext = true;
		clients[0].emit("event", makeAppliedEvent({id: "held-unknown"}));
		expect(queued).toHaveLength(1);
		await queued.shift()();
		expect(delivered).toHaveLength(1);
		expect(delivered[0].payload.operation.arguments).toEqual({});
	});

	it("does not let a queued owner-only fallback signal a replacement character", async () => {
		const queued = [];
		const repository = {
			isCharacterOwnerWriteContext: jest.fn(() => true),
			pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => {
				queued.push(fnDeliver);
				return new Promise(() => {});
			}),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("event", makeAppliedEvent({id: "old-character"}));
		coordinator.attach({characterId: "character-2"});

		await queued[0]();
		expect(delivered).toEqual([]);
	});

	it("routes a privacy-minimized cost-bearing proposal as an unscoped refresh signal", async () => {
		const {clients, coordinator} = makeCoordinator();
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("event", {
			id: "cost-proposal",
			campaignId: "campaign-1",
			sequence: 9,
			type: "character.operation.proposed",
			aggregateType: "semantic_operation",
			aggregateId: "operation-cost",
			payload: {
				operationId: "operation-cost",
				status: "proposed",
				contractVersion: 1,
				targetDisplaySnapshot: {identity: {name: "Campaign character"}},
				effectDisplaySnapshot: {label: "Cure Wounds"},
				expiresAt: "2030-01-01T00:00:00.000Z",
			},
		});
		await pFlush();

		expect(delivered).toEqual([expect.objectContaining({
			operationId: "operation-cost",
			characterId: null,
			targetCharacterId: null,
			status: "proposed",
			payload: {contractVersion: 1},
		})]);
	});

	it("delivers privacy-safe relevant transfer invalidations once", async () => {
		const {clients, coordinator} = makeCoordinator();
		const delivered = [];
		const notices = [];
		coordinator.on("inventoryTransfer", value => delivered.push(value));
		coordinator.on("recipientNotice", value => notices.push(value));
		coordinator.attach({characterId: "character-1"});
		const event = {
			id: "transfer-event",
			campaignId: "campaign-1",
			sequence: 12,
			type: "transfer.committed",
			aggregateType: "transfer",
			aggregateId: "private-transfer-id",
			actorAccountId: "private-account-id",
			payload: {
				sourceKind: "party_inventory",
				sourceId: "private-party-id",
				targetKind: "character",
				targetId: "character-1",
			},
		};

		clients[0].emit("event", event);
		clients[0].emit("event", event);
		clients[0].emit("event", {
			...event,
			id: "unrelated",
			payload: {...event.payload, sourceKind: "character", sourceId: "other", targetId: "another"},
		});
		const itemAward = {
			id: "item-award",
			campaignId: "campaign-1",
			sequence: 13,
			type: "item.granted",
			aggregateType: "character",
			aggregateId: "character-1",
			aggregateRevision: 4,
			payload: {
				entry: {
					id: "private-entry-id",
					item: {name: "<b>Rope</b>", source: "PHB", entries: ["private item body"], rarity: "common"},
					quantity: 1,
				},
				note: "<script>alert(1)</script> For the road",
				arbitrary: {secret: true},
			},
		};
		clients[0].emit("event", itemAward);
		clients[0].emit("event", itemAward);
		const xpAward = {
			id: "xp-award",
			campaignId: "campaign-1",
			sequence: 14,
			type: "xp.granted",
			aggregateType: "character",
			aggregateId: "character-1",
			aggregateRevision: 5,
			payload: {
				amount: 250,
				xp: 900,
				reason: "<b>Milestone</b>",
				hiddenCharacterState: {notes: "private"},
			},
		};
		clients[0].emit("event", xpAward);
		clients[0].emit("event", xpAward);
		clients[0].emit("event", {
			id: "other-item-award",
			campaignId: "campaign-1",
			sequence: 15,
			type: "item.granted",
			aggregateType: "character",
			aggregateId: "other",
			aggregateRevision: 8,
			payload: {entry: {id: "other-private-entry", item: {name: "Torch", source: "PHB"}, quantity: 1}},
		});
		clients[0].emit("event", {
			id: "stash-invalidation",
			campaignId: "campaign-1",
			sequence: 16,
			type: "party_inventory.invalidated",
			aggregateType: "campaign",
			aggregateId: "campaign-1",
			payload: {},
		});
		await pFlush();

		expect(delivered).toEqual([
			{
				eventId: "transfer-event",
				campaignId: "campaign-1",
				sequence: 12,
				type: "transfer.committed",
				isCurrentCharacterAffected: true,
				isPartyInventoryAffected: true,
			},
			{
				eventId: "item-award",
				campaignId: "campaign-1",
				sequence: 13,
				type: "item.granted",
				isCurrentCharacterAffected: true,
				isPartyInventoryAffected: false,
			},
			{
				eventId: "stash-invalidation",
				campaignId: "campaign-1",
				sequence: 16,
				type: "party_inventory.invalidated",
				isCurrentCharacterAffected: false,
				isPartyInventoryAffected: true,
			},
		]);
		expect(notices).toEqual([
			{
				eventId: "item-award",
				campaignId: "campaign-1",
				sequence: 13,
				kind: "item_award",
				itemName: "Rope",
				itemSource: "PHB",
				quantity: 1,
				reason: "alert(1) For the road",
			},
			{
				eventId: "xp-award",
				campaignId: "campaign-1",
				sequence: 14,
				kind: "xp_award",
				amount: 250,
				totalXp: 900,
				reason: "Milestone",
			},
		]);
		expect(JSON.stringify(notices)).not.toMatch(/private-entry-id|private item body|rarity|hiddenCharacterState|arbitrary/);
		expect(JSON.stringify(delivered)).not.toMatch(/private|character-1/);
	});

	it("fences queued delivery when a sheet is switched and reopened", async () => {
		const queued = [];
		const repository = {
			isCharacterOwnerWriteContext: jest.fn(() => true),
			pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => {
				queued.push(fnDeliver);
				return new Promise(() => {});
			}),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("event", makeAppliedEvent());

		coordinator.attach({characterId: "character-1"});
		expect(clients[0].close).toHaveBeenCalledTimes(1);
		expect(queued).toHaveLength(1);
		expect(queued[0]()).toBe(false);
		clients[1].emit("event", makeAppliedEvent({id: "reopened", operationId: "operation-2", sequence: 8}));
		expect(queued).toHaveLength(2);
		expect(queued[1]()).toBe(true);
		expect(delivered).toEqual([expect.objectContaining({eventId: "reopened"})]);
	});

	it("delivers a live item award exactly once when initial replay advances through the same batch", async () => {
		const deliveries = [];
		const repository = {
			pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => {
				deliveries.push(fnDeliver);
				return Promise.resolve();
			}),
		};
		const client = new HubRealtimeClient({
			campaignId: "campaign-1",
			location: {protocol: "https:", host: "tools.example"},
		});
		client.pConnect = jest.fn(async () => {});
		const coordinator = new CharacterSheetRealtimeCoordinator({
			campaignId: "campaign-1",
			isAuthenticated: true,
			repository,
			fnCreateRealtimeClient: () => client,
		});
		const notices = [];
		const inventoryEvents = [];
		const invalidations = [];
		coordinator.on("recipientNotice", value => notices.push(value));
		coordinator.on("inventoryTransfer", value => inventoryEvents.push(value));
		coordinator.on("projectionInvalidated", value => invalidations.push(value));
		coordinator.attach({characterId: "character-1"});

		const itemAward = {
			id: "item-award-live",
			campaignId: "campaign-1",
			sequence: 18,
			type: "item.granted",
			aggregateType: "character",
			aggregateId: "character-1",
			aggregateRevision: 4,
			payload: {
				entry: {
					id: "private-entry-id",
					item: {name: "<b>Longsword</b>", source: "PHB", entries: ["private item body"]},
					quantity: 2,
				},
				note: `<b>${"x".repeat(200)}</b>`,
			},
		};
		const invalidation = {
			id: "item-award-invalidation",
			campaignId: "campaign-1",
			sequence: 19,
			type: "character.projection.invalidated",
			aggregateType: "character",
			aggregateId: "character-1",
			aggregateRevision: 4,
			payload: {projectionRevision: 2},
		};

		client._handleMessage({type: "event", event: itemAward});
		client._handleMessage({type: "event", event: invalidation});
		client._handleMessage({
			type: "resync_complete",
			cursor: {campaignId: "campaign-1", lastSequence: 19},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2, operationWatermark: 0}],
			events: [itemAward, invalidation],
			replay: {scannedThroughSequence: 19, hasMore: false},
		});

		while (deliveries.length) deliveries.shift()();
		await pFlush();

		expect(client._lastSequence).toBe(19);
		expect(notices).toEqual([{
			eventId: "item-award-live",
			campaignId: "campaign-1",
			sequence: 18,
			kind: "item_award",
			itemName: "Longsword",
			itemSource: "PHB",
			quantity: 2,
			reason: "x".repeat(160),
		}]);
		expect(inventoryEvents).toEqual([expect.objectContaining({
			eventId: "item-award-live",
			sequence: 18,
			isCurrentCharacterAffected: true,
		})]);
		expect(invalidations).toEqual([
			expect.objectContaining({source: "cursor", lastSequence: 19}),
			expect.objectContaining({source: "event", eventId: "item-award-invalidation", sequence: 19}),
		]);
	});

	it("fences a delivery that was already queued when access is lost", () => {
		const queued = [];
		const repository = {
			isCharacterOwnerWriteContext: jest.fn(() => true),
			pEnqueueRealtimeDelivery: jest.fn(({fnDeliver}) => {
				queued.push(fnDeliver);
				return new Promise(() => {});
			}),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const delivered = [];
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("event", makeAppliedEvent());
		clients[0].emit("state", {state: "access_lost", code: 1008});

		expect(queued).toHaveLength(1);
		expect(queued[0]()).toBe(false);
		expect(delivered).toEqual([]);
	});

	it("tears down and fences delivery when access is lost", async () => {
		const {clients, coordinator} = makeCoordinator();
		const states = [];
		const delivered = [];
		coordinator.on("connectionState", () => { throw new Error("broken state observer"); });
		coordinator.on("connectionState", value => states.push(value));
		coordinator.on("semanticOperation", value => delivered.push(value));
		coordinator.attach({characterId: "character-1"});

		clients[0].emit("state", {state: "access_lost", code: 1008, reason: "Membership removed"});
		clients[0].emit("event", makeAppliedEvent());
		await pFlush();

		expect(states).toEqual([{state: "access_lost", code: 1008, reason: "Membership removed"}]);
		expect(clients[0].close).toHaveBeenCalledTimes(1);
		expect(delivered).toEqual([]);
		expect(coordinator.attach({characterId: "character-1"})).toBe(false);
		expect(clients).toHaveLength(1);
	});

	it("reports delivery failure without logging or retaining the event payload", async () => {
		const repository = {
			isCharacterOwnerWriteContext: jest.fn(() => true),
			pEnqueueRealtimeDelivery: jest.fn(() => Promise.reject(new Error("queue failed"))),
		};
		const {clients, coordinator} = makeCoordinator({repository});
		const errors = [];
		coordinator.on("deliveryError", value => errors.push(value));
		coordinator.attach({characterId: "character-1"});
		clients[0].emit("event", makeAppliedEvent());
		await pFlush();

		expect(errors).toEqual([{
			characterId: "character-1",
			deliveryType: "semanticOperation",
			sequence: 7,
		}]);
		expect(JSON.stringify(errors)).not.toContain("amount");
		expect(coordinator).not.toHaveProperty("_eventQueue");
	});
});

describe("Character Sheet realtime coordinator refresh churn", () => {
	const campaignInvalidation = ({id, sequence, actorAccountId}) => ({
		id,
		campaignId: "campaign-1",
		sequence,
		type: "character.projection.invalidated",
		aggregateType: "campaign",
		aggregateId: "campaign-1",
		aggregateRevision: null,
		actorAccountId,
		payload: {},
	});

	const attachWithBaseline = ({isLocalWriter = true} = {}) => {
		const repository = {
			...makeRepository(),
			isLocalCharacterWriter: jest.fn(() => isLocalWriter),
		};
		const {coordinator, clients} = makeCoordinator({repository});
		coordinator.attach({characterId: "character-1", membershipRole: "player"});
		clients[0].emit("cursor", {
			cursor: {campaignId: "campaign-1", lastSequence: 30},
			membership: {role: "player", accountId: "owner"},
			characterRefs: [{id: "character-1", revision: 4, projectionRevision: 2}],
		});
		return {coordinator, client: clients[0], repository};
	};

	it("keeps campaign-scope invalidations out of full authority revalidation and labels device-own echoes", async () => {
		const {coordinator, client, repository} = attachWithBaseline();
		await pFlush();
		const invalidate = jest.fn();
		const invalidations = [];
		coordinator.on("targetingInvalidated", invalidate);
		coordinator.on("projectionInvalidated", event => invalidations.push(event));
		client.emit("event", campaignInvalidation({id: "own", sequence: 31, actorAccountId: "owner"}));
		client.emit("event", campaignInvalidation({id: "foreign", sequence: 32, actorAccountId: "other"}));
		await pFlush();
		expect(invalidate).not.toHaveBeenCalled();
		expect(repository.isLocalCharacterWriter).toHaveBeenCalledWith({characterId: "character-1"});
		expect(invalidations).toEqual([
			expect.objectContaining({source: "event", scope: "campaign", isOwnEcho: true, sequence: 31}),
			expect.objectContaining({source: "event", scope: "campaign", isOwnEcho: false, sequence: 32}),
		]);
	});

	it("asks targeting to revalidate, without concealing, for a foreign campaign-scope invalidation only", () => {
		const {coordinator, client} = attachWithBaseline();
		const invalidated = jest.fn();
		const revalidations = [];
		coordinator.on("targetingInvalidated", invalidated);
		coordinator.on("targetingRevalidate", event => revalidations.push(event));
		client.emit("event", campaignInvalidation({id: "own", sequence: 31, actorAccountId: "owner"}));
		expect(revalidations).toEqual([]);
		// A peer's autosave and a peer's sharing-policy change arrive as the same payload-free invalidation (ADR 0011).
		// The cue is synchronous so earlier target reads are fenced before any await; concealment waits for the re-read.
		client.emit("event", campaignInvalidation({id: "peer", sequence: 32, actorAccountId: null}));
		expect(revalidations).toEqual([{campaignId: "campaign-1", sequence: 32}]);
		expect(invalidated).not.toHaveBeenCalled();
	});

	it("treats a same-account write as foreign when this page does not hold the editor lease", async () => {
		const {coordinator, client, repository} = attachWithBaseline({isLocalWriter: false});
		await pFlush();
		const revalidate = jest.fn();
		const invalidations = [];
		coordinator.on("targetingRevalidate", revalidate);
		coordinator.on("projectionInvalidated", event => invalidations.push(event));
		client.emit("event", campaignInvalidation({id: "second-device", sequence: 31, actorAccountId: "owner"}));
		await pFlush();
		expect(repository.isLocalCharacterWriter).toHaveBeenCalledWith({characterId: "character-1"});
		expect(revalidate).toHaveBeenCalledTimes(1);
		expect(invalidations).toEqual([
			expect.objectContaining({source: "event", scope: "campaign", isOwnEcho: false, sequence: 31}),
		]);
	});

	it("forwards every completed resync as a retry-only tick without fanning out cursor or state", async () => {
		const {coordinator, client} = attachWithBaseline();
		await pFlush();
		const ticks = [];
		const states = jest.fn();
		coordinator.on("resyncTick", tick => ticks.push(tick));
		coordinator.on("connectionState", states);
		for (let i = 0; i < 3; i++) client.emit("resynced", {isBaseline: false, isCursorChanged: false, lastSequence: 30});
		expect(ticks).toEqual([
			{isBaseline: false, isCursorChanged: false},
			{isBaseline: false, isCursorChanged: false},
			{isBaseline: false, isCursorChanged: false},
		]);
		expect(states).not.toHaveBeenCalled();
		coordinator.detach();
		client.emit("resynced", {isBaseline: false, isCursorChanged: false, lastSequence: 30});
		expect(ticks).toHaveLength(3);
	});
});
