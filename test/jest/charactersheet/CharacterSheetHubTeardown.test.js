/**
 * Campaign-rules teardown must actually remove campaign rules (ADR 0013, `teardown-rules`).
 *
 * The Character Sheet re-applies `setCampaignSettingsOverlay(this._hubContext?.rulesVersion?.rules)`
 * on every character load and on reset. Clearing the overlay alone is therefore NOT a teardown: a
 * retained `_hubContext` silently reinstalls the torn-down campaign rules on the next character
 * load. These tests pin the exclusive teardown owners and that leak specifically.
 */
import "./setup.js";
import {jest} from "@jest/globals";
import {CAMPAIGN_RULE_PROTOCOL_VERSION, evaluateCampaignRules} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {CAMPAIGN_RULES_POLICY_CAPABILITY, createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {CharacterSheetPeerTargeting} from "../../../js/charactersheet/charactersheet-peer-targeting.js";
import {
	CHARACTER_REALTIME_ACCESS_END_CAUSES,
	CharacterSheetRealtimeCoordinator,
} from "../../../js/charactersheet/charactersheet-realtime.js";

const CAMPAIGN_RULES = {thelemar_carryWeight: false, thelemar_criticalRolls: false};
const PEER_SOURCE_COST_CAPABILITY = Object.freeze({
	enabled: true,
	contractVersion: 1,
	protocolVersion: 4,
	operationVersion: 1,
	resourceKinds: ["spell_slot"],
	templateRegistryVersion: "peer-effects-v1",
});

function schemaV2Context (id, mutate = () => {}) {
	const policy = createDefaultCampaignRulesPolicy();
	mutate(policy);
	const rulesVersion = {id, version: 1, schemaVersion: 2, catalogVersion: 1, rules: policy};
	rulesVersion.ruleDecision = evaluateCampaignRules({
		capabilities: [CAMPAIGN_RULES_POLICY_CAPABILITY],
		personalSettings: {},
		protocolVersion: CAMPAIGN_RULE_PROTOCOL_VERSION,
		rulesVersion,
		surface: "characterOpen",
	});
	return {rulesVersion, brewBundle: null};
}

let CharacterSheetPage;
let originalCopyFast;

beforeAll(async () => {
	// `charactersheet.js` registers a `load` listener at module scope, and the Jest environment is
	// `node`. Stub just enough of `window` before importing it.
	globalThis.window = globalThis.window || {
		addEventListener: () => {},
		removeEventListener: () => {},
		location: {search: "", href: "http://localhost/charactersheet.html"},
	};
	// The shared setup stub round-trips through JSON and so throws on `undefined`, which the real
	// `MiscUtil.copyFast` tolerates. The overlay records `undefined` for absent settings keys.
	originalCopyFast = globalThis.MiscUtil.copyFast;
	globalThis.MiscUtil.copyFast = value => (value === undefined ? undefined : originalCopyFast(value));
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
});

afterAll(() => {
	if (originalCopyFast) globalThis.MiscUtil.copyFast = originalCopyFast;
});

/** Build a page without running `pInit`, then attach only the hub state these owners touch. */
function makePage () {
	const page = new CharacterSheetPage({characterRepository: {}});
	page._hubContext = {rulesVersion: {rules: CAMPAIGN_RULES}};
	page._state.setCampaignSettingsOverlay(page._hubContext.rulesVersion.rules);
	return page;
}

function makeContentContext ({sources = ["PHB"], species = ["Human (Base)|PHB"], editions = ["2014"], id = "rules-1", role = "player"} = {}) {
	return {
		membership: {role},
		rulesVersion: {
			id,
			rules: {},
			contentPolicy: {version: 1, sources, species, editions},
		},
		contentCatalog: {
			sources: ["PHB", "XPHB"],
			species: ["Human (Base)|PHB", "Elf|PHB", "Elf|XPHB"],
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		},
	};
}

function getContentCandidates () {
	return [
		{name: "Human", source: "PHB", edition: "classic", __prop: "race", _baseName: "Human", _baseSource: "PHB"},
		{name: "Elf", source: "PHB", edition: "classic", __prop: "race"},
		{name: "Elf", source: "XPHB", edition: "one", __prop: "race"},
	];
}

function deferred () {
	let resolve;
	let reject;
	const promise = new Promise((resolve_, reject_) => {
		resolve = resolve_;
		reject = reject_;
	});
	return {promise, resolve, reject};
}

async function pFlushPromises () {
	await new Promise(resolve => setTimeout(resolve, 0));
}

describe("Character Sheet hub teardown owners", () => {
	it("synchronously invalidates personal history on matching membership changes", () => {
		const page = makePage();
		page._hubCampaignId = "campaign-1";
		page._rollHistory = {onHubAuthorityChanged: jest.fn()};
		page._onHubMembershipChanged({campaignId: "other-campaign"});
		expect(page._rollHistory.onHubAuthorityChanged).not.toHaveBeenCalled();
		page._onHubMembershipChanged({campaignId: "campaign-1"});
		expect(page._rollHistory.onHubAuthorityChanged).toHaveBeenCalledTimes(1);
	});

	it("fences retained history immediately and clears it on private-character concealment", () => {
		const page = makePage();
		page._isHubCharacter = true;
		page._rollHistory = {onHubConnectionState: jest.fn(), resetCharacterScopeUi: jest.fn()};
		page._fenceHubGeneration();
		expect(page._rollHistory.onHubConnectionState).toHaveBeenLastCalledWith({state: "suspended"});
		page._concealHubPrivateCharacter();
		expect(page._rollHistory.onHubConnectionState).toHaveBeenLastCalledWith({state: "access_lost"});
		expect(page._rollHistory.resetCharacterScopeUi).toHaveBeenCalledTimes(1);
	});

	it("applies campaign rules as a settings overlay while the context is active", () => {
		const page = makePage();
		expect(page._state.getSettings().thelemar_carryWeight).toBe(false);
	});

	it("clears campaign rules and drops the context so a later load cannot reinstall them", () => {
		const page = makePage();

		page._clearHubRules();

		expect(page._hubContext).toBeNull();
		expect(page._state.getSettings().thelemar_carryWeight).toBe(true);

		// This is the exact re-application performed by `_pLoadCharacter` / `_createNewCharacter`.
		page._state.clearCampaignSettingsOverlay();
		page._state.setCampaignSettingsOverlay(page._hubContext?.rulesVersion?.rules);
		expect(page._state.getSettings().thelemar_carryWeight).toBe(true);
	});

	it("is idempotent", () => {
		const page = makePage();
		page._clearHubRules();
		expect(() => page._clearHubRules()).not.toThrow();
		expect(page._state.getSettings().thelemar_carryWeight).toBe(true);
	});

	it("keeps each teardown owner exclusive so no stage does another stage's work", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const order = [];
		page._hubRealtime = {detach: () => order.push("realtime")};
		page._hubEffects = {deactivate: () => order.push("effects")};
		page._partyInventory = {detach: () => order.push("partyInventory")};
		page._characterRepository = {clearRealtimeReconciliation: () => order.push("reconciliation")};

		const generationBefore = page._hubRealtimeGeneration;
		page._fenceHubGeneration();
		expect(page._hubRealtimeGeneration).toBe(generationBefore + 1);
		expect(order).toEqual([]);

		page._detachHubRealtimeClient();
		// The realtime owner touches only the realtime client.
		expect(order).toEqual(["realtime"]);

		page._detachHubProjections();
		expect(order).toEqual(["realtime", "partyInventory", "effects", "reconciliation"]);
	});

	it("keeps the composed detach helper covering every non-rules owner exactly once", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const order = [];
		page._hubRealtime = {detach: () => order.push("realtime")};
		page._hubEffects = {deactivate: () => order.push("effects")};
		page._partyInventory = {detach: () => order.push("partyInventory")};
		page._characterRepository = {clearRealtimeReconciliation: () => order.push("reconciliation")};

		page._detachHubRealtime();

		expect(order).toEqual(["realtime", "partyInventory", "effects", "reconciliation"]);
		for (const stage of ["realtime", "partyInventory", "effects", "reconciliation"]) {
			expect(order.filter(entry => entry === stage)).toHaveLength(1);
		}
	});

	it("leaves teardown owners safe when the hub subsystems were never created", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		expect(() => {
			page._fenceHubGeneration();
			page._detachHubRealtimeClient();
			page._detachHubProjections();
			page._clearHubRules();
		}).not.toThrow();
	});

	it("is resource-pinned from coordinator creation, before heavy initialisation finishes", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const host = page._getHubActiveCampaignHost();

		// `_currentCharacterId` is only set after characters load. If pinning waited for it, a
		// remote selection arriving mid-startup would be treated as a free switch and could abort
		// or rebind this page while its URL, repository, and realtime still point at campaign A.
		expect(page._currentCharacterId).toBeFalsy();
		expect(host.isResourcePinned()).toBe(true);
	});

	it("only activates context for the campaign the page is bound to", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._hubCampaignId = "33333333-3333-4333-8333-333333333333";
		const host = page._getHubActiveCampaignHost();

		expect(host.shouldActivateContext({campaignId: page._hubCampaignId})).toBe(true);
		// The repository, realtime, roll log, and URL are bound to `_hubCampaignId`; activating a
		// different campaign's rules here would desynchronise them.
		expect(host.shouldActivateContext({campaignId: "44444444-4444-4444-8444-444444444444"})).toBe(false);
	});

	it("conceals private character state before later teardown stages run", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._isHubCharacter = true;
		page._currentCharacterId = "private-character";
		page._state._data.name = "Private Character";
		page._closeCharacterScopedTransientUi = jest.fn();
		const host = page._getHubActiveCampaignHost();

		await host.pTeardownProjections();

		expect(page._closeCharacterScopedTransientUi).toHaveBeenCalledTimes(1);
		expect(page._currentCharacterId).toBeNull();
		expect(page._state._data.name).toBe("");
	});

	it("places the access-loss alert outside the render-replaceable sheet root", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._isHubCharacter = true;
		page._currentCharacterId = "private-character";
		page._state._data.name = "Private Character";
		const calls = [];
		const message = {setAttribute: (...args) => calls.push(["setAttribute", ...args])};
		const main = {
			before: value => calls.push(["before", value]),
			hidden: false,
			replaceChildren: () => calls.push(["replaceChildren"]),
		};
		const staleMessage = {remove: () => calls.push(["removeStale"])};
		const previousDocument = globalThis.document;
		globalThis.document = {
			body: {append: value => calls.push(["append", value])},
			createElement: () => message,
			getElementById: () => staleMessage,
			querySelector: () => main,
		};

		try {
			page._concealHubPrivateCharacter();
		} finally {
			globalThis.document = previousDocument;
		}

		expect(calls).toContainEqual(["replaceChildren"]);
		expect(main.hidden).toBe(true);
		expect(calls).toContainEqual(["removeStale"]);
		expect(message).toMatchObject({
			id: "charsheet-campaign-access-ended",
			className: "ve-flex-vh-center ve-h-100 ve-muted",
			textContent: "Campaign access ended. Reload or return to the Campaign Hub.",
		});
		expect(calls).toContainEqual(["setAttribute", "role", "alert"]);
		expect(calls).toContainEqual(["before", message]);
		expect(calls).not.toContainEqual(["append", message]);
	});

	it("conceals a character when its resource-level realtime access ends", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._isHubCharacter = true;
		page._currentCharacterId = "private-character";
		page._state._data.name = "Private Character";
		page._hubEffects = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._peerTargeting = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._partyInventory = {detach: jest.fn()};
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		page._hubRealtime = {detach: jest.fn()};
		page._campaign = {render: jest.fn()};
		const previousDocument = globalThis.document;
		globalThis.document = {
			body: {append: jest.fn()},
			createElement: () => ({setAttribute: jest.fn()}),
			getElementById: () => null,
			querySelector: () => ({replaceChildren: jest.fn(), before: jest.fn(), hidden: false}),
		};

		try {
			page._onHubRealtimeConnectionState({
				state: "closed",
				reason: "Character is no longer available in this campaign.",
				isCharacterAccessEnded: true,
			});
		} finally {
			globalThis.document = previousDocument;
		}

		expect(page._currentCharacterId).toBeNull();
		expect(page._state._data.name).toBe("");
		expect(page._partyInventory.detach).toHaveBeenCalled();
		expect(page._hubEffects.deactivate).toHaveBeenCalled();
		expect(page._campaign.render).toHaveBeenCalled();
	});

	it("clears campaign context when campaign archive closes the character stream", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._isHubCharacter = true;
		page._currentCharacterId = "private-character";
		page._state._data.name = "Private Character";
		page._hubEffects = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._peerTargeting = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._partyInventory = {detach: jest.fn()};
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		page._hubRealtime = {detach: jest.fn()};
		page._campaign = {resetCharacterScope: jest.fn(), render: jest.fn()};
		page._hubActiveCampaign = {
			pHandleAccessLoss: jest.fn(async () => {}),
			pHandleSurfaceRoleLoss: jest.fn(async () => {}),
		};
		const previousDocument = globalThis.document;
		globalThis.document = {
			body: {append: jest.fn()},
			createElement: () => ({setAttribute: jest.fn()}),
			getElementById: () => null,
			querySelector: () => ({replaceChildren: jest.fn(), before: jest.fn(), hidden: false}),
		};

		try {
			page._onHubRealtimeConnectionState({
				state: "closed",
				reason: "Campaign is no longer active.",
				isCharacterAccessEnded: true,
				accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.CAMPAIGN,
			});
			await Promise.resolve();
		} finally {
			globalThis.document = previousDocument;
		}

		expect(page._hubActiveCampaign.pHandleAccessLoss).toHaveBeenCalledWith({campaignId: page._hubCampaignId});
		expect(page._hubActiveCampaign.pHandleSurfaceRoleLoss).not.toHaveBeenCalled();
	});

	it("preserves campaign selection when DM role loss closes a read-only character stream", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._isHubCharacter = true;
		page._currentCharacterId = "private-character";
		page._state._data.name = "Private Character";
		page._hubEffects = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._peerTargeting = {onConnectionState: jest.fn(), deactivate: jest.fn()};
		page._partyInventory = {detach: jest.fn()};
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		page._hubRealtime = {detach: jest.fn()};
		page._campaign = {resetCharacterScope: jest.fn(), render: jest.fn()};
		page._hubActiveCampaign = {
			pHandleAccessLoss: jest.fn(async () => {}),
			pHandleSurfaceRoleLoss: jest.fn(async () => {}),
		};
		const previousDocument = globalThis.document;
		globalThis.document = {
			body: {append: jest.fn()},
			createElement: () => ({setAttribute: jest.fn()}),
			getElementById: () => null,
			querySelector: () => ({replaceChildren: jest.fn(), before: jest.fn(), hidden: false}),
		};

		try {
			page._onHubRealtimeConnectionState({
				state: "closed",
				reason: "Your campaign role no longer permits this character view.",
				isCharacterAccessEnded: true,
				accessEndCause: CHARACTER_REALTIME_ACCESS_END_CAUSES.SURFACE_ROLE,
			});
			await Promise.resolve();
		} finally {
			globalThis.document = previousDocument;
		}

		expect(page._hubActiveCampaign.pHandleSurfaceRoleLoss).toHaveBeenCalledTimes(1);
		expect(page._hubActiveCampaign.pHandleAccessLoss).not.toHaveBeenCalled();
	});
});

describe("Character Sheet campaign content context lifecycle", () => {
	it("intersects source, edition, and species policy while leaving local sheets unchanged", () => {
		const localPage = new CharacterSheetPage({characterRepository: {}});
		expect(localPage.filterByAllowedSources(getContentCandidates())).toEqual(getContentCandidates());

		const campaignPage = new CharacterSheetPage({characterRepository: {}});
		campaignPage._applyHubContext(makeContentContext());
		expect(campaignPage.filterByAllowedSources(getContentCandidates())).toEqual([
			expect.objectContaining({name: "Human", source: "PHB", _baseName: "Human"}),
		]);
	});

	it("applies the server default catalog boundary before a campaign publishes rules", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext({
			rulesVersion: null,
			brewBundle: null,
			contentCatalog: {
				sources: ["PHB", "XPHB"],
				species: ["Human (Base)|PHB", "Elf|XPHB"],
				sourceEditions: {PHB: "2014", XPHB: "2024"},
			},
		});

		expect(page.filterByAllowedSources([
			...getContentCandidates(),
			{name: "Personal feat", source: "PERSONAL", __prop: "feat", edition: "classic"},
		])).toEqual([
			expect.objectContaining({name: "Human", source: "PHB"}),
			expect.objectContaining({name: "Elf", source: "XPHB"}),
		]);
	});

	it("resynchronizes peer targeting when authoritative capability context changes", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._currentCharacterId = "source-character";
		page._peerTargeting = {
			activate: jest.fn(),
			deactivate: jest.fn(),
		};

		page._applyHubContext({
			membership: {role: "player"},
			rulesVersion: null,
			brewBundle: null,
			capabilities: {peerSourceCosts: {enabled: false}},
		});
		expect(page._peerTargeting.activate).toHaveBeenLastCalledWith({characterId: "source-character", membershipRole: "player"});

		page._applyHubContext({
			membership: {role: "player"},
			rulesVersion: {id: "rules-1", rules: {}},
			brewBundle: null,
			capabilities: {peerSourceCosts: {enabled: true}},
		});
		expect(page._peerTargeting.activate).toHaveBeenCalledTimes(2);
		expect(page._peerTargeting.activate).toHaveBeenLastCalledWith({characterId: "source-character", membershipRole: "player"});

		page._clearHubRules();
		expect(page._peerTargeting.deactivate).toHaveBeenCalledTimes(1);
	});

	it("blocks candidates immediately during refresh and activates only the refreshed policy", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._renderCharacter = jest.fn();
		page._campaign = {render: jest.fn()};
		const refresh = deferred();
		page._hubCampaignContext = {pRefresh: jest.fn(() => refresh.promise)};

		page._onHubCampaignContextChanged();

		expect(page._isHubContextRefreshing).toBe(true);
		expect(page._hubContext).toBeNull();
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([]);

		refresh.resolve(makeContentContext({
			sources: ["XPHB"],
			species: ["Elf|XPHB"],
			editions: ["2024"],
			id: "rules-2",
		}));
		await pFlushPromises();

		expect(page._isHubContextRefreshing).toBe(false);
		expect(page._hubContext.rulesVersion.id).toBe("rules-2");
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([
			expect.objectContaining({name: "Elf", source: "XPHB"}),
		]);
		expect(page._renderCharacter).toHaveBeenCalledTimes(1);
	});

	it.each([
		{type: "rules.activated", aggregateId: "rules-1"},
		{type: "brew.activated", aggregateId: "brew-1"},
	])("ignores a replay of the already-active $type context", ({type, aggregateId}) => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext({
			...makeContentContext(),
			brewBundle: {id: "brew-1", contentHash: "hash-1"},
		});
		page._campaign = {render: jest.fn()};
		page._hubCampaignContext = {pRefresh: jest.fn()};

		page._onHubCampaignContextChanged({type, aggregateId});

		expect(page._hubCampaignContext.pRefresh).not.toHaveBeenCalled();
		expect(page._hubContext.rulesVersion.id).toBe("rules-1");
		expect(page._isHubContextRefreshing).toBe(false);
	});

	it("refreshes when the active campaign homebrew is removed even though the event names the active bundle", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext({
			...makeContentContext(),
			brewBundle: {id: "brew-1", contentHash: "hash-1"},
		});
		page._campaign = {render: jest.fn()};
		page._hubCampaignContext = {pRefresh: jest.fn(() => new Promise(() => {}))};

		page._onHubCampaignContextChanged({type: "brew.deactivated", aggregateId: "brew-1"});

		expect(page._hubCampaignContext.pRefresh).toHaveBeenCalledTimes(1);
		expect(page._isHubContextRefreshing).toBe(true);
	});

	it("ignores an authoritative cursor that matches the active context", () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext({
			...makeContentContext(),
			brewBundle: {id: "brew-1", contentHash: "hash-1"},
		});
		page._campaign = {render: jest.fn()};
		page._hubCampaignContext = {pRefresh: jest.fn()};

		page._onHubCampaignContextChanged({
			type: "campaign.cursor",
			rulesVersionId: "rules-1",
			brewBundleVersionId: "brew-1",
		});

		expect(page._hubCampaignContext.pRefresh).not.toHaveBeenCalled();
		expect(page._hubContext.rulesVersion.id).toBe("rules-1");
	});

	it("lets the newest activation supersede an in-flight context refresh", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._renderCharacter = jest.fn();
		page._campaign = {render: jest.fn()};
		const first = deferred();
		const second = deferred();
		page._hubCampaignContext = {
			pRefresh: jest.fn()
				.mockReturnValueOnce(first.promise)
				.mockReturnValueOnce(second.promise),
		};

		page._onHubCampaignContextChanged({type: "rules.activated", aggregateId: "rules-2"});
		page._onHubCampaignContextChanged({type: "rules.activated", aggregateId: "rules-3"});
		first.resolve(makeContentContext({id: "rules-2"}));
		second.resolve(makeContentContext({
			sources: ["XPHB"],
			species: ["Elf|XPHB"],
			editions: ["2024"],
			id: "rules-3",
		}));
		await pFlushPromises();

		expect(page._hubContext.rulesVersion.id).toBe("rules-3");
		expect(page._isHubContextRefreshing).toBe(false);
		expect(page._renderCharacter).toHaveBeenCalledTimes(1);
	});

	it("suspends a draft through rules activation and resumes only for a current player", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const targeting = {
			activate: jest.fn(),
			deactivate: jest.fn(),
			suspend: jest.fn(),
		};
		page._currentCharacterId = "source-character";
		page._peerTargeting = targeting;
		page._applyHubContext(makeContentContext({id: "rules-1"}));
		page._campaign = {render: jest.fn()};
		page._renderCharacter = jest.fn();
		page._hubCampaignContext = {
			pRefresh: jest.fn(async () => makeContentContext({id: "rules-2", role: "spectator"})),
		};
		targeting.activate.mockClear();
		targeting.deactivate.mockClear();

		page._onHubCampaignContextChanged({type: "rules.activated", aggregateId: "rules-2"});
		expect(targeting.suspend).toHaveBeenCalledTimes(1);
		expect(targeting.deactivate).not.toHaveBeenCalled();
		await pFlushPromises();

		expect(targeting.activate).toHaveBeenCalledWith({
			characterId: "source-character",
			membershipRole: "spectator",
		});
	});

	it.each([
		{role: "player", expectedDraftCount: 1, expectedCharacterId: "source-character"},
		{role: "spectator", expectedDraftCount: 0, expectedCharacterId: null},
		{role: "co_dm", expectedDraftCount: 0, expectedCharacterId: null},
	])("revalidates a live membership event and resumes targeting only for $role", async ({role, expectedDraftCount, expectedCharacterId}) => {
		const clientListeners = new Map();
		const realtimeClient = {
			on: jest.fn((type, listener) => {
				clientListeners.set(type, listener);
				return () => clientListeners.delete(type);
			}),
			pConnect: jest.fn(async () => {}),
			close: jest.fn(),
		};
		const repository = {
			pEnqueueRealtimeDelivery: jest.fn(async ({fnDeliver}) => fnDeliver()),
		};
		const realtime = new CharacterSheetRealtimeCoordinator({
			campaignId: "campaign-1",
			isAuthenticated: true,
			repository,
			fnCreateRealtimeClient: () => realtimeClient,
		});
		const page = new CharacterSheetPage({characterRepository: {}});
		page._hubCampaignId = "campaign-1";
		page._currentCharacterId = "source-character";
		page._campaign = {render: jest.fn()};
		page._renderCharacter = jest.fn();
		page._hubRealtime = realtime;
		const targeting = new CharacterSheetPeerTargeting({
			campaignId: "campaign-1",
			api: {pListCharacterOutgoingActions: jest.fn(async () => [])},
			fnGetCharacterId: () => page._currentCharacterId,
			fnIsOwner: () => true,
			fnGetRulesVersionId: () => page._hubContext?.rulesVersion?.id,
			fnGetCapability: () => page._hubContext?.capabilities?.peerSourceCosts,
		});
		page._peerTargeting = targeting;
		page._applyHubContext({
			...makeContentContext({id: "rules-1", role: "player"}),
			capabilities: {peerSourceCosts: PEER_SOURCE_COST_CAPABILITY},
		});
		targeting._drafts.set("frozen-draft", {
			commandId: "command-1",
			draftKey: "frozen-draft",
			sourceCharacterId: "source-character",
		});
		const refresh = deferred();
		page._hubCampaignContext = {pRefresh: jest.fn(() => refresh.promise)};
		expect(page._initHubRealtimeListeners()).toBe(true);
		expect(realtime.attach({characterId: "source-character"})).toBe(true);

		clientListeners.get("cursor")({
			cursor: {campaignId: "campaign-1", lastSequence: 17},
			membership: {accountId: "viewer-account", role: "player"},
			characterRefs: [{id: "source-character", revision: 4, projectionRevision: 2}],
		});
		await pFlushPromises();

		clientListeners.get("event")({
			id: "role-change",
			campaignId: "campaign-1",
			sequence: 18,
			type: "membership.role_changed",
			aggregateType: "membership",
			aggregateId: "opaque-membership",
			payload: {accountId: "viewer-account", role},
		});
		await pFlushPromises();
		expect(targeting._isSuspended).toBe(true);
		expect(targeting._drafts.size).toBe(1);

		refresh.resolve({
			...makeContentContext({id: "rules-1", role}),
			capabilities: {peerSourceCosts: PEER_SOURCE_COST_CAPABILITY},
		});
		await pFlushPromises();

		expect(targeting._drafts.size).toBe(expectedDraftCount);
		expect(targeting._characterId).toBe(expectedCharacterId);
		realtime.detach();
		targeting.deactivate();
	});

	it("discards a stale refresh after disconnect and cannot remain refresh-locked", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._campaign = {render: jest.fn()};
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		const refresh = deferred();
		page._hubCampaignContext = {pRefresh: jest.fn(() => refresh.promise)};

		page._onHubCampaignContextChanged();
		page._onHubRealtimeConnectionState({state: "closed"});
		refresh.resolve(makeContentContext({sources: ["XPHB"], species: ["Elf|XPHB"], editions: ["2024"], id: "stale"}));
		await pFlushPromises();

		expect(page._hubContext).toBeNull();
		expect(page._isHubContextUnavailable).toBe(true);
		expect(page._isHubContextRefreshing).toBe(false);
		expect(page._hubContextRefreshActiveGeneration).toBeNull();
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([]);
	});

	it("revalidates a closed connection on live but never reuses policy after access loss", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._renderCharacter = jest.fn();
		page._campaign = {render: jest.fn()};
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		page._hubCampaignContext = {
			pRefresh: jest.fn(async ({fnIsCurrent}) => fnIsCurrent()
				? makeContentContext({sources: ["XPHB"], species: ["Elf|XPHB"], editions: ["2024"], id: "rules-reconnected"})
				: null),
		};
		const campaignContext = page._hubCampaignContext;

		page._onHubRealtimeConnectionState({state: "closed"});
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([]);
		page._onHubRealtimeConnectionState({state: "live"});
		await pFlushPromises();

		expect(page._hubContext.rulesVersion.id).toBe("rules-reconnected");
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([
			expect.objectContaining({name: "Elf", source: "XPHB"}),
		]);

		page._onHubRealtimeConnectionState({state: "access_lost"});
		page._onHubRealtimeConnectionState({state: "live"});
		await pFlushPromises();

		expect(page._hubContext).toBeNull();
		expect(page._isHubContextUnavailable).toBe(true);
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([]);
		expect(campaignContext.pRefresh).toHaveBeenCalledTimes(1);
		expect(page._hubCampaignContext).toBeNull();
	});

	it("revalidates capability-only configuration changes after an ordinary reconnect", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const targeting = {
			activate: jest.fn(),
			deactivate: jest.fn(),
			suspend: jest.fn(),
			onConnectionState: jest.fn(),
		};
		page._currentCharacterId = "source-character";
		page._peerTargeting = targeting;
		page._campaign = {render: jest.fn()};
		page._renderCharacter = jest.fn();
		page._characterRepository = {clearRealtimeReconciliation: jest.fn()};
		page._hubCampaignContext = {
			pRefresh: jest.fn(async () => ({
				...makeContentContext({id: "rules-1"}),
				capabilities: {peerSourceCosts: {enabled: false}},
			})),
		};
		page._applyHubContext({
			...makeContentContext({id: "rules-1"}),
			capabilities: {peerSourceCosts: {enabled: true}},
		});
		targeting.activate.mockClear();
		targeting.deactivate.mockClear();

		page._onHubRealtimeConnectionState({state: "reconnecting", attempt: 1});
		expect(page._hubContext).toBeNull();
		expect(page._isHubContextRevalidationRequired).toBe(true);
		expect(targeting.suspend).toHaveBeenCalledTimes(1);
		expect(targeting.deactivate).not.toHaveBeenCalled();

		page._onHubRealtimeConnectionState({state: "live"});
		await pFlushPromises();

		expect(page._hubCampaignContext.pRefresh).toHaveBeenCalledTimes(1);
		expect(page._hubContext).toMatchObject({
			rulesVersion: {id: "rules-1"},
			capabilities: {peerSourceCosts: {enabled: false}},
		});
		expect(targeting.activate).toHaveBeenCalledWith({characterId: "source-character", membershipRole: "player"});
		expect(page._isHubContextRevalidationRequired).toBe(false);
	});

	it("routes realtime access loss through the full campaign teardown", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._hubCampaignId = "campaign-1";
		page._applyHubContext(makeContentContext());
		page._campaign = {render: jest.fn()};
		page._hubActiveCampaign = {pHandleAccessLoss: jest.fn(async () => {})};

		page._onHubRealtimeConnectionState({state: "access_lost"});
		await pFlushPromises();

		expect(page._hubActiveCampaign.pHandleAccessLoss).toHaveBeenCalledWith({campaignId: "campaign-1"});
		expect(page._hubContext).toBeNull();
		expect(page._isHubContextUnavailable).toBe(true);
		expect(page._campaign.render).not.toHaveBeenCalled();
	});

	it("keeps candidates blocked after a failed refresh until a later successful revalidation", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._campaign = {render: jest.fn()};
		page._hubCampaignContext = {pRefresh: jest.fn(async () => { throw new Error("offline"); })};

		page._onHubCampaignContextChanged();
		await pFlushPromises();

		expect(page._hubContext).toBeNull();
		expect(page._isHubContextUnavailable).toBe(true);
		expect(page._isHubContextRevalidationRequired).toBe(true);
		expect(page._isHubContextRefreshing).toBe(false);
		expect(page.filterByAllowedSources(getContentCandidates())).toEqual([]);
		expect(page.isCampaignContentEntityAllowed({name: "Custom", source: "Custom"})).toBe(false);
		expect(page.isCampaignContentMutationAllowed({after: {name: "Custom", source: "Custom"}})).toBe(false);
	});

	it("fences an in-flight context refresh during rules teardown", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		page._applyHubContext(makeContentContext());
		page._campaign = {render: jest.fn()};
		page._renderCharacter = jest.fn();
		const refresh = deferred();
		page._hubCampaignContext = {pRefresh: jest.fn(() => refresh.promise)};

		page._onHubCampaignContextChanged({type: "rules.activated", aggregateId: "rules-2"});
		await page._getHubActiveCampaignHost().pTeardownRules();
		refresh.resolve(makeContentContext({id: "rules-2"}));
		await pFlushPromises();

		expect(page._hubContext).toBeNull();
		expect(page._isHubContextUnavailable).toBe(true);
		expect(page._isHubContextRefreshing).toBe(false);
		expect(page._renderCharacter).not.toHaveBeenCalled();
	});
});

describe("carry authority basis follows the campaign context lifecycle", () => {
	/**
	 * REGRESSION. The carry summary is only trusted when the basis it was stamped with matches
	 * the one the server expects. The server derives `kind: "campaign"` for any character with a
	 * `campaignId`, so a sheet that never stamps the context keeps publishing `kind: "detached"`,
	 * the two never match, and `carrySummary` is silently withheld for EVERY campaign character
	 * — a total, invisible loss of the feature rather than a wrong number.
	 *
	 * That is exactly what shipped in the first cut of this branch: `setCarryAuthorityContext()`
	 * existed with zero production call sites. These tests pin both halves of the lifecycle.
	 */
	const CONTEXT = {
		rulesVersion: {id: "rules-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules: CAMPAIGN_RULES},
		brewBundle: {contentHash: "brew-1"},
	};

	/** Drive the real activation hook rather than a hand-rolled imitation of it. */
	async function activate (page, context = CONTEXT) {
		await page._getHubActiveCampaignHost().pOnContextActivated({context});
	}

	it("stamps the campaign basis when the context activates", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");

		await activate(page);

		const basis = page._state.getCarryAuthorityBasis();
		expect(basis).toMatchObject({kind: "campaign", rulesVersionId: "rules-1", brewBundleHash: "brew-1"});
	});

	it("the stamped basis reaches the serialized document, which is what the server reads", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page);
		expect(page._state.toJson().carry.basis).toMatchObject({
			kind: "campaign", rulesVersionId: "rules-1", brewBundleHash: "brew-1",
		});
	});

	it("records a campaign with no active rules version as an OBSERVATION, not as detached", async () => {
		// Null here means "there was no active rules version when I saved" — a real state. It
		// must still be a CAMPAIGN basis, so that activating a rules version later correctly
		// invalidates every summary authored before it.
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page, {rulesVersion: null, brewBundle: null});
		expect(page._state.getCarryAuthorityBasis()).toMatchObject({
			kind: "campaign", rulesVersionId: null, brewBundleHash: null,
		});
	});

	it("returns to the detached basis through rules teardown", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page);
		expect(page._state.getCarryAuthorityBasis().kind).toBe("campaign");

		page._clearHubRules();

		// A summary stamped with a campaign this sheet has left must stop claiming to be current.
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");
	});

	it("moves in lockstep with the settings overlay, whose values feed the basis digest", async () => {
		// The digest covers the carry-relevant settings, which the overlay can change. If the
		// two were wired at different points, a character could carry a digest computed under
		// one rule set while stamped with another.
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page);
		expect(page._state.getSettings().thelemar_carryWeight).toBe(false);
		expect(page._state.getCarryAuthorityBasis().kind).toBe("campaign");

		page._clearHubRules();
		expect(page._state.getSettings().thelemar_carryWeight).toBe(true);
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");
	});

	it("teardown is idempotent for the basis too", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page);
		page._clearHubRules();
		expect(() => page._clearHubRules()).not.toThrow();
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");
	});

	it("drops the retained context when a realtime replacement fails", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page);
		page._hubApi = {pGetCampaignContext: async () => { throw new Error("offline"); }};
		page._hubCampaignId = "campaign";
		page._renderCharacter = () => {};

		await page._pRefreshHubRules({rulesVersionId: "rules-2"});

		expect(page._hubContext).toBeNull();
		expect(page._state.getSettings().thelemar_carryWeight).toBe(true);
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");
	});

	it("recovers a failed realtime replacement on reconnect without restoring stale rules", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page, schemaV2Context("rules-1"));
		let isOffline = true;
		page._hubApi = {
			pGetCampaignContext: async () => {
				if (isOffline) throw new Error("offline");
				return schemaV2Context("rules-2", policy => {
					policy.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
				});
			},
		};
		page._hubCampaignId = "campaign";
		page._renderCharacter = () => {};

		await page._pRefreshHubRules({rulesVersionId: "rules-2"});
		expect(page._hubContext).toBeNull();
		expect(page._hubRulesRefreshBlocked).toBe(true);
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");

		isOffline = false;
		page._onHubRealtimeConnectionState({state: "live"});
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(page._hubContext.rulesVersion.id).toBe("rules-2");
		expect(page._hubRulesRefreshBlocked).toBe(false);
		expect(page._state.getSettings().thelemar_jumping).toBe(false);
	});

	it("clears a lagging policy response and retries the expected version on live", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page, schemaV2Context("rules-1"));
		let isCurrent = false;
		page._hubApi = {
			pGetCampaignContext: async () => isCurrent
				? schemaV2Context("rules-2")
				: schemaV2Context("rules-1"),
		};
		page._hubCampaignId = "campaign";
		page._renderCharacter = () => {};

		expect(await page._pRefreshHubRules({rulesVersionId: "rules-2"})).toBe(false);
		expect(page._hubContext).toBeNull();
		expect(page._hubRulesRefreshBlocked).toBe(true);
		expect(page._hubRulesPendingVersionId).toBe("rules-2");
		expect(page._state.getCarryAuthorityBasis().kind).toBe("detached");

		isCurrent = true;
		page._onHubRealtimeConnectionState({state: "live"});
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(page._hubContext.rulesVersion.id).toBe("rules-2");
		expect(page._hubRulesRefreshBlocked).toBe(false);
		expect(page._hubRulesPendingVersionId).toBeNull();

		page._clearHubRules();
		expect(page._hubRulesPendingVersionId).toBeNull();
		expect(page._hubRulesRefreshBlocked).toBe(false);
	});

	it("lets transfer recovery accept the latest active rules over an obsolete pending version", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page, schemaV2Context("rules-1"));
		page._hubRulesPendingVersionId = "rules-2";
		page._hubRulesRefreshBlocked = true;
		let refreshCount = 0;
		page._hubApi = {
			pGetCampaignContext: async () => {
				if (++refreshCount === 1) throw new Error("offline");
				return schemaV2Context("rules-3");
			},
		};
		page._hubCampaignId = "campaign";
		page._renderCharacter = () => {};

		expect(await page._pRefreshHubRules({isUseLatest: true})).toBe(false);
		expect(page._hubRulesPendingVersionId).toBeNull();
		expect(page._hubRulesRefreshBlocked).toBe(true);

		expect(await page._pRefreshHubRules({isUseLatest: true})).toBe(true);
		expect(refreshCount).toBe(2);
		expect(page._hubContext.rulesVersion.id).toBe("rules-3");
		expect(page._hubRulesPendingVersionId).toBeNull();
		expect(page._hubRulesRefreshBlocked).toBe(false);
	});

	it("replaces schema-v2 decisions atomically across master-toggle changes and rollback", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		const off = schemaV2Context("rules-off", policy => {
			policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = false;
			policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2024";
		});
		await activate(page, off);
		expect(page._state.getSettings()).toMatchObject({
			enableTgtt: false,
			thelemar_carryWeight: false,
			thelemar_jumping: false,
		});

		await activate(page, schemaV2Context("rules-on", policy => {
			policy.rules.find(rule => rule.id === "tgtt.jumping").parameters.enabled = false;
		}));
		expect(page._hubContext.rulesVersion.id).toBe("rules-on");
		expect(page._state.getSettings()).toMatchObject({
			enableTgtt: true,
			thelemar_carryWeight: true,
			thelemar_jumping: false,
		});
	});

	it("ignores an older realtime replacement that resolves after the newest one", async () => {
		const page = new CharacterSheetPage({characterRepository: {}});
		await activate(page, schemaV2Context("rules-1"));
		let resolveOld;
		let resolveNew;
		const oldLoad = new Promise(resolve => resolveOld = resolve);
		const newLoad = new Promise(resolve => resolveNew = resolve);
		let call = 0;
		page._hubApi = {pGetCampaignContext: () => (++call === 1 ? oldLoad : newLoad)};
		page._hubCampaignId = "campaign";
		page._renderCharacter = () => {};

		const oldRefresh = page._pRefreshHubRules({rulesVersionId: "rules-2"});
		const newRefresh = page._pRefreshHubRules({rulesVersionId: "rules-3"});
		resolveNew(schemaV2Context("rules-3"));
		expect(await newRefresh).toBe(true);
		resolveOld(schemaV2Context("rules-2"));
		expect(await oldRefresh).toBe(false);
		expect(page._hubContext.rulesVersion.id).toBe("rules-3");
	});
});
