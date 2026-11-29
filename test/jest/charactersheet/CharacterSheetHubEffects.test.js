import {jest} from "@jest/globals";
import "./setup.js";
import {CharacterSheetHubEffects} from "../../../js/charactersheet/charactersheet-hub-effects.js";

const makeAction = ({
	actionId = "action-1",
	sourceName = "Aster",
	effectLabel = "Steadying Word",
	outcomeLabel = "Restore 4 hit points",
} = {}) => ({
	actionId,
	contractVersion: 1,
	status: "proposed",
	expiresAt: "2026-01-02T00:00:00.000Z",
	presentation: {sourceName, effectLabel, outcomeLabel},
	capabilities: {canApprove: true, canReject: true},
});

const makeOperation = ({operationId = "action-1", kind = "hp.heal", args = {amount: 4}} = {}) => ({
	operationId,
	kind,
	version: 1,
	targetCharacterId: "character-1",
	arguments: args,
});

const makeDeferred = () => {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return {promise, resolve, reject};
};

const pFlush = () => new Promise(resolve => setImmediate(resolve));

describe("Character Sheet Hub effect controls", () => {
	let root;
	let api;
	let listeners;
	let controller;
	let timerCallbacks;
	let onAuthoritativeApproval;

	beforeEach(() => {
		root = globalThis.e_({tag: "div"});
		listeners = new Map();
		timerCallbacks = [];
		onAuthoritativeApproval = jest.fn();
		globalThis.window = {
			addEventListener: jest.fn((type, listener) => listeners.set(`window:${type}`, listener)),
			removeEventListener: jest.fn(),
		};
		globalThis.document = {
			activeElement: null,
			visibilityState: "visible",
			addEventListener: jest.fn((type, listener) => listeners.set(`document:${type}`, listener)),
			removeEventListener: jest.fn(),
		};
		globalThis.CSS = {escape: value => value};
		api = {
			pListCharacterPendingActions: jest.fn(async () => []),
			pResolveStructuredAction: jest.fn(),
		};
		controller = new CharacterSheetHubEffects({
			campaignId: "campaign-1",
			api,
			root,
			fnCreateId: () => "command-1",
			fnSetTimeout: fn => {
				timerCallbacks.push(fn);
				return timerCallbacks.length;
			},
			fnClearTimeout: jest.fn(),
			fnOnAuthoritativeApproval: onAuthoritativeApproval,
		});
		expect(controller.init()).toBe(true);
	});

	it("is a no-op without Hub capability", () => {
		const local = new CharacterSheetHubEffects({root});
		expect(local.init()).toBe(false);
		expect(local.activate({characterId: "local-1"})).toBe(false);
		expect(root.hidden).toBe(true);
	});

	it("hides owner-only controls when authorization is unavailable", async () => {
		api.pListCharacterPendingActions.mockRejectedValue(Object.assign(new Error("hidden"), {code: "CHARACTER_NOT_FOUND"}));
		controller.activate({characterId: "character-1"});
		await pFlush();

		expect(controller._isAuthorized).toBe(false);
		expect(root.hidden).toBe(true);
		expect(root.textContent).not.toContain("hidden");
	});

	it("renders the server-projected outcome in the approval card", () => {
		const card = controller._getApprovalCard(controller._getNormalizedAction(makeAction()));
		const [copy] = card._children;
		expect(copy._children.map(element => element.textContent)).toEqual([
			"Steadying Word",
			"Restore 4 hit points",
			"From Aster",
		]);
	});

	it("fetches on open, reconnect, and focus or visible-tab restoration until realtime is live", async () => {
		controller.activate({characterId: "character-1"});
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledWith({
			campaignId: "campaign-1",
			characterId: "character-1",
		});

		listeners.get("window:focus")();
		await pFlush();
		listeners.get("document:visibilitychange")();
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(3);

		controller.onConnectionState({state: "live"});
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(4);
	});

	describe("refresh churn", () => {
		it("does not refetch or rebuild approvals on focus, tab restoration, or identical refreshes while live", async () => {
			api.pListCharacterPendingActions.mockImplementation(async () => [makeAction()]);
			controller.activate({characterId: "character-1"});
			controller.onConnectionState({state: "live"});
			await pFlush();
			const fetchesAfterLive = api.pListCharacterPendingActions.mock.calls.length;
			const buildCard = jest.spyOn(controller, "_getApprovalCard");

			for (let i = 0; i < 5; i++) {
				listeners.get("window:focus")();
				listeners.get("document:visibilitychange")();
				await pFlush();
			}
			expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(fetchesAfterLive);

			for (let i = 0; i < 3; i++) await controller.pRefresh();
			expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(fetchesAfterLive + 3);
			expect(buildCard).not.toHaveBeenCalled();
		});

		it("retries a failed load on resync ticks only until it succeeds", async () => {
			api.pListCharacterPendingActions.mockRejectedValueOnce(new Error("offline"));
			controller.activate({characterId: "character-1"});
			controller.onConnectionState({state: "live"});
			await pFlush();
			api.pListCharacterPendingActions.mockImplementation(async () => [makeAction()]);
			const before = api.pListCharacterPendingActions.mock.calls.length;

			controller.onResyncTick?.();
			await pFlush();
			expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(before + 1);
			for (let i = 0; i < 3; i++) {
				controller.onResyncTick();
				await pFlush();
			}
			expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(before + 1);
		});

		it("still refetches on focus after a failed load and rebuilds only when requests change", async () => {
			api.pListCharacterPendingActions.mockRejectedValueOnce(new Error("offline"));
			controller.activate({characterId: "character-1"});
			controller.onConnectionState({state: "live"});
			await pFlush();
			api.pListCharacterPendingActions.mockImplementation(async () => [makeAction()]);
			const before = api.pListCharacterPendingActions.mock.calls.length;

			listeners.get("window:focus")();
			await pFlush();
			expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(before + 1);
			const buildCard = jest.spyOn(controller, "_getApprovalCard");

			await controller.pRefresh();
			expect(buildCard).not.toHaveBeenCalled();

			api.pListCharacterPendingActions.mockImplementation(async () => [makeAction(), makeAction({actionId: "action-2"})]);
			await controller.pRefresh();
			expect(buildCard.mock.calls.map(([action]) => action.actionId)).toEqual(["action-1", "action-2"]);
		});
	});

	it("refetches when a proposal arrives during the initial authorization read", async () => {
		const initial = makeDeferred();
		api.pListCharacterPendingActions
			.mockImplementationOnce(() => initial.promise)
			.mockResolvedValueOnce([makeAction({actionId: "action-new"})]);
		controller.activate({characterId: "character-1"});
		controller.onRealtimeOperation({
			status: "proposed",
			operationId: "action-new",
		});
		initial.resolve([]);
		await pFlush();
		await pFlush();

		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(2);
		expect([...controller._actions.keys()]).toEqual(["action-new"]);
	});

	it("clears resolver controls when realtime authorization is lost", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		controller.onConnectionState({state: "access_lost"});

		expect(controller._isAuthorized).toBe(false);
		expect(controller._actions.size).toBe(0);
		expect(root.hidden).toBe(true);
		listeners.get("window:focus")();
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(1);

		controller.onConnectionState({state: "live"});
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(2);
	});

	it("starts a fresh fetch after capability is revoked and restored during an in-flight fetch", async () => {
		const stale = makeDeferred();
		api.pListCharacterPendingActions
			.mockImplementationOnce(() => stale.promise)
			.mockResolvedValueOnce([makeAction({actionId: "action-restored"})]);
		controller.activate({characterId: "character-1"});
		controller.onConnectionState({state: "access_lost"});
		controller.onConnectionState({state: "live"});
		await pFlush();
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(2);
		expect([...controller._actions.keys()]).toEqual(["action-restored"]);
		stale.resolve([makeAction({actionId: "action-stale"})]);
		await pFlush();

		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(2);
		expect([...controller._actions.keys()]).toEqual(["action-restored"]);
		expect(controller._isLoading).toBe(false);
		expect(controller._pRefreshActive).toBeNull();
	});

	it("fences stale fetches when the open character changes", async () => {
		const first = makeDeferred();
		const second = makeDeferred();
		api.pListCharacterPendingActions
			.mockImplementationOnce(() => first.promise)
			.mockImplementationOnce(() => second.promise);

		controller.activate({characterId: "character-1"});
		controller.activate({characterId: "character-2"});
		second.resolve([makeAction({actionId: "action-new"})]);
		await pFlush();
		first.resolve([makeAction({actionId: "action-stale"})]);
		await pFlush();

		expect([...controller._actions.keys()]).toEqual(["action-new"]);
	});

	it("does not let an in-flight refresh overwrite a newer realtime request", async () => {
		api.pListCharacterPendingActions.mockResolvedValueOnce([makeAction()]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		const refresh = makeDeferred();
		api.pListCharacterPendingActions
			.mockImplementationOnce(() => refresh.promise)
			.mockResolvedValueOnce([makeAction(), makeAction({actionId: "action-new"})]);
		const pRefreshing = controller.pRefresh();

		controller.onRealtimeOperation({
			status: "proposed",
			targetCharacterId: "character-1",
			payload: makeAction({actionId: "action-new"}),
		});
		refresh.resolve([makeAction()]);
		await pRefreshing;
		await pFlush();

		expect([...controller._actions.keys()]).toEqual(["action-1", "action-new"]);
		expect(api.pListCharacterPendingActions).toHaveBeenCalledTimes(3);
	});

	it("deduplicates projected realtime requests and removes terminal requests", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		const event = {
			status: "proposed",
			targetCharacterId: "character-1",
			payload: makeAction(),
		};
		expect(controller.onRealtimeOperation(event)).toBe(true);
		expect(controller.onRealtimeOperation(event)).toBe(true);
		expect(controller._actions.size).toBe(1);
		expect(controller.onRealtimeOperation({
			status: "rejected",
			targetCharacterId: "character-1",
			operationId: "action-1",
		})).toBe(true);
		expect(controller._actions.size).toBe(0);
	});

	it("keeps decisions single-flight and reuses the command identity after a retry", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const first = makeDeferred();
		const operation = makeOperation();
		api.pResolveStructuredAction
			.mockImplementationOnce(() => first.promise)
			.mockResolvedValueOnce({
				operation: {status: "applied", operation, resultingCharacterRevision: 2},
				eventIds: ["event-1", "event-2"],
				operationWatermark: 20,
			});
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		await expect(controller.pResolve({actionId: "action-1", decision: "reject"})).resolves.toBe(false);
		expect(api.pResolveStructuredAction).toHaveBeenCalledTimes(1);
		first.reject(Object.assign(new Error("offline"), {code: "NETWORK_ERROR"}));
		await expect(pending).resolves.toBe(false);
		expect(controller._actions.get("action-1").error).toContain("Try again");

		await expect(controller.pResolve({actionId: "action-1", decision: "accept"})).resolves.toBe(true);
		expect(api.pResolveStructuredAction).toHaveBeenCalledTimes(2);
		expect(api.pResolveStructuredAction.mock.calls[0][0].idempotencyKey).toBe("command-1");
		expect(api.pResolveStructuredAction.mock.calls[1][0].idempotencyKey).toBe("command-1");
		expect(controller._actions.get("action-1").decisionState).toBe("waiting");
	});

	it("preserves single-flight decision state across an interleaved refresh and successful resolve", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const response = makeDeferred();
		api.pResolveStructuredAction.mockImplementation(() => response.promise);
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		await controller.pRefresh();
		expect(controller._actions.get("action-1")).toMatchObject({
			decisionState: "submitting",
			decision: "accept",
			error: null,
		});
		await expect(controller.pResolve({actionId: "action-1", decision: "reject"})).resolves.toBe(false);
		expect(api.pResolveStructuredAction).toHaveBeenCalledTimes(1);

		response.resolve({
			operation: {status: "applied", operation: makeOperation(), resultingCharacterRevision: 2},
			eventIds: ["event-1", "event-2"],
			operationWatermark: 20,
		});
		await expect(pending).resolves.toBe(true);
		expect(controller._actions.get("action-1")).toMatchObject({
			decisionState: "waiting",
			decision: "accept",
			error: null,
		});
	});

	it("updates the live refreshed action after an interleaved resolve failure", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const response = makeDeferred();
		api.pResolveStructuredAction.mockImplementation(() => response.promise);
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		const actionBeforeRefresh = controller._actions.get("action-1");
		await controller.pRefresh();
		const actionAfterRefresh = controller._actions.get("action-1");
		expect(actionAfterRefresh).not.toBe(actionBeforeRefresh);
		response.reject(Object.assign(new Error("offline"), {code: "NETWORK_ERROR"}));

		await expect(pending).resolves.toBe(false);
		expect(actionAfterRefresh.decisionState).toBeNull();
		expect(actionAfterRefresh.decision).toBeNull();
		expect(actionAfterRefresh.error).toContain("Try again");
		expect(controller._actions.get("action-1")).toBe(actionAfterRefresh);
	});

	it("preserves newer recovery state when an older resolve later fails", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const response = makeDeferred();
		api.pResolveStructuredAction.mockImplementation(() => response.promise);
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		await controller.pRefresh();
		controller.onApplicationError({operationId: "action-1"});
		response.reject(Object.assign(new Error("offline"), {code: "NETWORK_ERROR"}));

		await expect(pending).resolves.toBe(false);
		expect(controller._actions.get("action-1")).toMatchObject({
			decisionState: "recovery",
			error: expect.stringContaining("recovery is required"),
		});
	});

	it("fails closed when authorization is lost during a decision", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		api.pResolveStructuredAction.mockRejectedValue(Object.assign(new Error("hidden"), {code: "FORBIDDEN"}));
		controller.activate({characterId: "character-1"});
		await pFlush();

		await expect(controller.pResolve({actionId: "action-1", decision: "accept"})).resolves.toBe(false);
		expect(controller._isAuthorized).toBe(false);
		expect(controller._actions.size).toBe(0);
		expect(root.textContent).not.toContain("hidden");
	});

	it("passes only the authoritative applied envelope to the sheet reconciliation callback", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const operation = makeOperation();
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {
				status: "applied",
				operation,
				resultingCharacterRevision: 2,
				appliedEventId: "target-event",
				sourceDisplaySnapshot: {name: "must not escape"},
			},
			eventIds: ["event-1", "event-2"],
			operationWatermark: 20,
		});
		controller.activate({characterId: "character-1"});
		await pFlush();
		await controller.pResolve({actionId: "action-1", decision: "accept"});
		expect(controller._actions.has("action-1")).toBe(true);
		expect(controller._notices.size).toBe(0);
		expect(onAuthoritativeApproval).toHaveBeenCalledWith({
			actionId: "action-1",
			characterId: "character-1",
			eventId: "target-event",
			leg: "target",
			sequence: 20,
			operation,
			resultingCharacterRevision: 2,
			sourceCost: undefined,
		});

		expect(controller.onApplied({
			operation: makeOperation(),
			beforeData: {hp: {current: 5, max: 20, temp: 0}},
			afterData: {hp: {current: 9, max: 20, temp: 0}},
		})).toBe(true);
		expect(controller._actions.has("action-1")).toBe(false);
		expect([...controller._notices.values()][0].message).toBe("4 hit points restored by the campaign.");
	});

	it("shows one owner notice for changed and no-op v2 modifier events", async () => {
		const operation = {
			operationId: "modifier-operation-1",
			targetCharacterId: "character-1",
			kind: "named_modifier.add",
			version: 2,
			arguments: {modifier: {id: "modifier-operation-1", name: "Ward", type: "ac", value: 1}},
		};
		controller.activate({characterId: "character-1"});
		await pFlush();
		expect(controller.onApplied({operation})).toBe(true);
		expect([...controller._notices.values()].map(notice => notice.message)).toEqual(["Ward added by the DM."]);
		expect(controller.onApplied({operation})).toBe(false);
		expect(controller._notices.size).toBe(1);

		expect(controller.onApplied({
			operation: {...operation, operationId: "modifier-operation-noop", kind: "named_modifier.remove", arguments: {modifierId: "missing"}},
			changed: false,
		})).toBe(true);
		expect([...controller._notices.values()].map(notice => notice.message)).toEqual([
			"Ward added by the DM.",
			"Campaign modifier update applied; custom modifier was not present.",
		]);
	});

	it("shows owner notices for DM temporary hit points and spell effect groups", async () => {
		const grant = {
			operationId: "temp-operation-1",
			targetCharacterId: "character-1",
			kind: "hp.temp_grant",
			version: 2,
			arguments: {amount: 8},
		};
		controller.activate({characterId: "character-1"});
		await pFlush();
		expect(controller.onApplied({operation: grant})).toBe(true);
		expect(controller.onApplied({operation: {...grant, operationId: "temp-operation-2", arguments: {amount: 3}}, changed: false})).toBe(true);
		expect(controller.onApplied({
			operation: {
				operationId: "spell-operation-1",
				targetCharacterId: "character-1",
				kind: "effect_group.apply",
				version: 2,
				arguments: {group: {kind: "spell", ref: {name: "Shield of Faith", source: "XPHB"}}},
			},
		})).toBe(true);
		expect([...controller._notices.values()].map(notice => notice.message)).toEqual([
			"8 temporary hit points granted by the DM.",
			"3 temporary hit points granted by the DM; your larger temporary hit points were kept.",
			"Shield of Faith (spell) applied by the DM.",
		]);
	});

	it("shows owner notices for every DM counter-pack operation without leaking hidden state", async () => {
		const counter = (operationId, kind, args) => ({operationId, targetCharacterId: "character-1", kind, version: 2, arguments: args});
		const operations = [
			[counter("c-1", "hp.temp_set", {amount: 6}), true],
			[counter("c-2", "hp.temp_set", {amount: 0}), true],
			[counter("c-3", "hp.temp_set", {amount: 6}), false],
			[counter("c-4", "inspiration.set", {value: true}), true],
			[counter("c-5", "inspiration.set", {value: false}), true],
			[counter("c-6", "inspiration.set", {value: true}), false],
			[counter("c-7", "exhaustion.adjust", {delta: 2}), true],
			[counter("c-8", "exhaustion.adjust", {delta: -1}), true],
			[counter("c-9", "exhaustion.adjust", {delta: 1}), false],
			[counter("c-10", "resource.spend", {binding: {kind: "feature_use", id: "secret-resource-id"}, amount: 2}), true],
			[counter("c-11", "resource.restore", {binding: {kind: "item_charge", id: "secret-item-id"}, amount: 1}), true],
			[counter("c-12", "resource.restore", {binding: {kind: "feature_use", id: "secret-resource-id"}, amount: 1}), false],
			[counter("c-13", "pact_slot.spend", {amount: 1}), true],
			[counter("c-14", "pact_slot.restore", {amount: 2}), true],
			[counter("c-15", "pact_slot.restore", {amount: 1}), false],
			[counter("c-16", "hit_dice.spend", {die: "d8", amount: 2}), true],
			[counter("c-17", "hit_dice.restore", {die: "d10", amount: 1}), true],
			[counter("c-18", "hit_dice.restore", {die: "d10", amount: 1}), false],
			[counter("c-19", "death_save.set", {successes: 1, failures: 2}), true],
			[counter("c-20", "death_save.set", {successes: 0, failures: 0}), false],
		];
		controller.activate({characterId: "character-1"});
		await pFlush();
		const messages = [];
		for (const [operation, changed] of operations) {
			expect(controller.onApplied({operation, changed})).toBe(true);
			messages.push(controller._notices.get(operation.operationId)?.message);
		}
		expect(messages).toEqual([
			"Temporary hit points set to 6 by the DM.",
			"Temporary hit points cleared by the DM.",
			"Campaign update applied; your temporary hit points were already 6.",
			"Inspiration granted by the DM.",
			"Inspiration removed by the DM.",
			"Campaign update applied; your inspiration was already set.",
			"Exhaustion increased by 2 by the DM.",
			"Exhaustion reduced by 1 by the DM.",
			"Campaign update applied; your exhaustion level was unchanged.",
			"2 resource uses spent by the DM.",
			"1 resource use restored by the DM.",
			"Campaign update applied; that resource was already full.",
			"1 pact slot spent by the DM.",
			"2 pact slots restored by the DM.",
			"Campaign update applied; your pact slots were already full.",
			"2 d8 hit dice spent by the DM.",
			"1 d10 hit die restored by the DM.",
			"Campaign update applied; your d10 hit dice were already full.",
			"Death saves set to 1 success and 2 failures by the DM.",
			"Campaign update applied; your death saves were unchanged.",
		]);
		expect(messages.join("\n")).not.toMatch(/secret|res-|inv-/);
	});

	it("forwards the approval response when realtime wins so repository deduplication can prove coverage", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const response = makeDeferred();
		api.pResolveStructuredAction.mockImplementation(() => response.promise);
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		expect(controller.onApplied({
			operation: makeOperation(),
			beforeData: {hp: {current: 5, max: 20, temp: 0}},
			afterData: {hp: {current: 9, max: 20, temp: 0}},
		})).toBe(true);
		response.resolve({
			operation: {status: "applied", operation: makeOperation(), resultingCharacterRevision: 2},
			eventIds: ["event-1", "event-2"],
			operationWatermark: 20,
		});

		await expect(pending).resolves.toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledTimes(1);
		expect(controller._notices.size).toBe(1);
	});

	it("still forwards an applied response when a pending-list refresh removes its card", async () => {
		api.pListCharacterPendingActions.mockResolvedValueOnce([makeAction()]).mockResolvedValueOnce([]);
		const response = makeDeferred();
		api.pResolveStructuredAction.mockImplementation(() => response.promise);
		controller.activate({characterId: "character-1"});
		await pFlush();

		const pending = controller.pResolve({actionId: "action-1", decision: "accept"});
		await controller.pRefresh();
		expect(controller._actions.has("action-1")).toBe(false);
		response.resolve({
			operation: {status: "applied", operation: makeOperation(), resultingCharacterRevision: 2},
			eventIds: ["event-1", "event-2"],
			operationWatermark: 20,
		});

		await expect(pending).resolves.toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledTimes(1);
	});

	it("reconciles an applied operation when rejection loses the race to acceptance", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const operation = makeOperation();
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {
				status: "applied",
				operation,
				resultingCharacterRevision: 2,
				appliedEventId: "target-event",
			},
			operationWatermark: 20,
		});
		controller.activate({characterId: "character-1"});
		await pFlush();

		await expect(controller.pResolve({actionId: "action-1", decision: "reject"})).resolves.toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledWith(expect.objectContaining({
			actionId: "action-1",
			leg: "target",
			eventId: "target-event",
			operation,
		}));
		expect(controller._actions.has("action-1")).toBe(true);
	});

	it("forwards a combined self-target envelope with its source cost", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		const operation = makeOperation();
		const sourceCost = {
			version: 1,
			components: [{kind: "spell_slot", pool: "standard", level: 1, amount: 1}],
		};
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {
				status: "applied",
				leg: "combined",
				operation,
				sourceResult: {sourceCost, resultingSourceCharacterRevision: 2},
				resultingCharacterRevision: 2,
				appliedEventId: "combined-event",
			},
			operationWatermark: 20,
		});
		controller.activate({characterId: "character-1"});
		await pFlush();

		await expect(controller.pResolve({actionId: "action-1", decision: "accept"})).resolves.toBe(true);
		expect(onAuthoritativeApproval).toHaveBeenCalledWith({
			actionId: "action-1",
			characterId: "character-1",
			eventId: "combined-event",
			leg: "combined",
			sequence: 20,
			operation,
			sourceCost,
			resultingCharacterRevision: 2,
		});
	});

	it("removes a failed terminal request from the actionable inbox", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		api.pResolveStructuredAction.mockResolvedValue({
			operation: {status: "failed", failureCode: "unavailable"},
		});
		controller.activate({characterId: "character-1"});
		await pFlush();

		await expect(controller.pResolve({actionId: "action-1", decision: "accept"})).resolves.toBe(true);
		expect(controller._actions.has("action-1")).toBe(false);
		expect(root.textContent).not.toContain("Accept");
	});

	it("removes a waiting request when repository coverage proves its effect is already adopted", async () => {
		controller.activate({characterId: "character-1"});
		controller._actions.set("action-1", controller._getNormalizedAction(makeAction()));
		controller._commandIds.set("action-1:accept", "command-1");

		expect(controller.onAuthoritativeCoverage({operationId: "action-1"})).toBe(true);
		expect(controller._actions.has("action-1")).toBe(false);
		expect(controller._commandIds.has("action-1:accept")).toBe(false);
		expect(controller._notices.size).toBe(0);
	});

	it("removes a rejected request from the authoritative response", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		api.pResolveStructuredAction.mockResolvedValue({operation: {status: "rejected"}});
		controller.activate({characterId: "character-1"});
		await pFlush();
		await expect(controller.pResolve({actionId: "action-1", decision: "reject"})).resolves.toBe(true);
		expect(controller._actions.has("action-1")).toBe(false);
	});

	it("shows one accessible notice per adopted operation and never a success notice for a failed adoption", () => {
		controller.activate({characterId: "character-1"});
		const externalFocus = {dataset: {}};
		document.activeElement = externalFocus;
		const operation = makeOperation({kind: "hp.damage"});
		expect(controller.onApplied({operation})).toBe(true);
		expect(controller.onApplied({operation})).toBe(false);
		expect(controller._notices.size).toBe(1);
		expect(document.activeElement).toBe(externalFocus);
		timerCallbacks.at(-1)();
		expect(controller.onApplied({operation})).toBe(false);
		expect(controller._notices.size).toBe(0);

		controller.onApplicationError({operationId: "action-failed"});
		expect([...controller._notices.values()].filter(it => it.kind === "success")).toHaveLength(0);
		expect([...controller._notices.values()].filter(it => it.kind === "error")).toHaveLength(1);
	});

	it("keeps a bounded recovery notice visible while newer successes rotate", () => {
		controller.activate({characterId: "character-1"});
		controller.onApplicationError({operationId: "failed-operation"});
		for (let i = 0; i < 5; ++i) {
			controller.onApplied({operation: makeOperation({operationId: `success-${i}`, kind: "hp.damage"})});
		}
		expect(controller._notices.has("error:failed-operation")).toBe(true);
		expect([...controller._notices.values()].filter(it => it.kind === "success")).toHaveLength(3);
	});

	it("restores dismiss focus when notices are added or expire", () => {
		controller.activate({characterId: "character-1"});
		controller.onApplied({operation: makeOperation({operationId: "first", kind: "hp.damage"})});
		const replacementDismiss = {focus: jest.fn()};
		controller._noticesRoot.querySelector = jest.fn(selector => selector.includes("first") ? replacementDismiss : null);
		document.activeElement = {dataset: {hubNoticeId: "first"}};

		controller.onApplied({operation: makeOperation({operationId: "second", kind: "hp.damage"})});
		expect(replacementDismiss.focus).toHaveBeenCalledWith({preventScroll: true});

		const remainingDismiss = {focus: jest.fn()};
		controller._noticesRoot.querySelector = jest.fn(selector => selector === "button" ? remainingDismiss : null);
		document.activeElement = {dataset: {hubNoticeId: "first"}};
		timerCallbacks[0]();
		expect(remainingDismiss.focus).toHaveBeenCalledWith({preventScroll: true});
	});

	it("reports the authoritative clamped spell-slot restoration outcome", () => {
		controller.activate({characterId: "character-1"});
		controller.onApplied({
			operation: makeOperation({
				kind: "spell_slot.restore",
				args: {level: 2, amount: 3},
			}),
			beforeData: {spellcasting: {spellSlots: {2: {current: 2, max: 3}}}},
			afterData: {spellcasting: {spellSlots: {2: {current: 3, max: 3}}}},
		});
		expect([...controller._notices.values()][0].message).toBe("1 level 2 spell slot restored by the campaign.");
	});

	it("reports authoritative no-op condition outcomes without claiming a change", () => {
		controller.activate({characterId: "character-1"});
		const condition = {name: "Poisoned", source: "XPHB"};
		controller.onApplied({
			operation: makeOperation({operationId: "add-noop", kind: "condition.add", args: {condition}}),
			beforeData: {conditions: [condition]},
			afterData: {conditions: [condition]},
		});
		controller.onApplied({
			operation: makeOperation({operationId: "remove-noop", kind: "condition.remove", args: {condition}}),
			beforeData: {conditions: []},
			afterData: {conditions: []},
		});

		expect([...controller._notices.values()].map(it => it.message)).toEqual([
			"Campaign condition update applied; Poisoned was already present.",
			"Campaign condition update applied; Poisoned was not present.",
		]);
	});

	it("reports an authoritative full-slot no-op explicitly", () => {
		controller.activate({characterId: "character-1"});
		controller.onApplied({
			operation: makeOperation({
				operationId: "restore-noop",
				kind: "spell_slot.restore",
				args: {level: 2, amount: 3},
			}),
			changed: false,
			beforeData: {spellcasting: {spellSlots: {2: {current: 3, max: 3}}}},
			afterData: {spellcasting: {spellSlots: {2: {current: 3, max: 3}}}},
		});

		expect([...controller._notices.values()][0].message)
			.toBe("Campaign spell-slot restoration applied; level 2 slots were already full.");
	});

	it("moves focus to the request card while its decision controls are disabled", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		const card = {focus: jest.fn()};
		const disabledButton = {disabled: true, focus: jest.fn()};
		controller._approvalsRoot.querySelector = jest.fn(selector => {
			if (selector.startsWith("button")) return disabledButton;
			if (selector.startsWith("article")) return card;
			return null;
		});
		document.activeElement = {dataset: {hubActionId: "action-1", hubDecision: "accept"}};

		controller._actions.get("action-1").decisionState = "submitting";
		controller._actions.get("action-1").decision = "accept";
		controller._renderApprovals();

		expect(disabledButton.focus).not.toHaveBeenCalled();
		expect(card.focus).toHaveBeenCalledWith({preventScroll: true});
	});

	it("moves focus back into the sheet after the last request resolves", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([makeAction()]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		const hpInput = {focus: jest.fn()};
		document.getElementById = jest.fn(() => hpInput);
		controller._approvalsRoot.querySelector = jest.fn(() => null);
		controller._noticesRoot.querySelector = jest.fn(() => null);
		document.activeElement = {dataset: {hubActionId: "action-1", hubDecision: "reject"}};

		controller.onRealtimeOperation({
			status: "rejected",
			targetCharacterId: "character-1",
			operationId: "action-1",
		});

		expect(hpInput.focus).toHaveBeenCalledWith({preventScroll: true});
	});

	it("retains only the privacy-safe server projection", async () => {
		api.pListCharacterPendingActions.mockResolvedValue([{
			...makeAction(),
			targetCharacterId: "private-character-id",
			originActorAccountId: "private-account-id",
			sourceEntity: {secret: "private"},
			choice: {secretNote: "private"},
		}]);
		controller.activate({characterId: "character-1"});
		await pFlush();
		expect(controller._actions.get("action-1")).toMatchObject(makeAction());
		expect(JSON.stringify(controller._actions.get("action-1"))).not.toMatch(/private|characterId|accountId|sourceEntity|choice/);
	});
});
