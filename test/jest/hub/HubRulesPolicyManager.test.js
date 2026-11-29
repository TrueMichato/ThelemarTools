import {jest} from "@jest/globals";

import {
	CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION,
	CAMPAIGN_STASH_SELF_SERVICE_RULE_ID,
	adaptLegacyCampaignRules,
	createDefaultCampaignRulesPolicy,
	getPublicCampaignRulesCatalog,
	withCampaignStashWithdrawalPolicy,
} from "../../../js/hub/hub-campaign-rules.js";
import {HubRulesPolicyManager} from "../../../js/hub/hub-rules-policy-manager.js";

function getManager (overrides = {}) {
	return Object.assign(Object.create(HubRulesPolicyManager.prototype), {
		_campaignId: "campaign",
		_context: {},
		_management: {activeRulesVersionId: null, versions: []},
		_draft: {dirty: true},
		_isBusy: false,
		_isLoading: false,
		_isOffline: false,
		_isPolicyRefreshRequired: false,
		_isReadOnlyAfterAccessChange: false,
		_policyLoadGeneration: 0,
		_pendingPolicyLoads: 0,
		_setLoading: jest.fn(),
		_setStatus: jest.fn(),
		_renderFilters: jest.fn(),
		_renderCatalog: jest.fn(),
		_renderHistory: jest.fn(),
		_renderReview: jest.fn(),
		_renderRollbackReview: jest.fn(),
		_fnRenderError: jest.fn(),
		...overrides,
	});
}

function getDeferred () {
	let resolve;
	let reject;
	const promise = new Promise((resolve_, reject_) => {
		resolve = resolve_;
		reject = reject_;
	});
	return {promise, reject, resolve};
}

function getElement (overrides = {}) {
	return {
		append (...children) { this.children.push(...children); },
		children: [],
		classList: {toggle: jest.fn()},
		dataset: {},
		disabled: false,
		replaceChildren (...children) {
			this.children = children;
			this.textContent = "";
		},
		setAttribute: jest.fn(),
		addEventListener (type, fn) { (this.listeners ||= {})[type] = fn; },
		dispatch (type) { this.listeners?.[type]?.(); },
		textContent: "",
		...overrides,
	};
}

describe("HubRulesPolicyManager freshness", () => {
	it("preserves a dirty draft but keeps mutations disabled across offline to online", () => {
		const manager = getManager();
		const draft = manager._draft;
		manager._handleOffline();
		manager._handleOnline();
		expect(manager._draft).toBe(draft);
		expect(manager._isOffline).toBe(false);
		expect(manager._isPolicyRefreshRequired).toBe(true);
		expect(manager._isMutationUnavailable()).toBe(true);
		expect(manager._setStatus).toHaveBeenLastCalledWith(
			"Back online. Reload policy history before activating changes.",
			true,
		);
	});

	it("clears the reconnect gate only after policy history reload succeeds", async () => {
		const manager = getManager({
			_isPolicyRefreshRequired: true,
			_api: {pGetRulesPolicyManagement: jest.fn().mockRejectedValueOnce(new Error("offline"))},
		});
		await manager._pLoad({preservedDraft: manager._draft});
		expect(manager._isPolicyRefreshRequired).toBe(true);
		manager._api.pGetRulesPolicyManagement.mockResolvedValueOnce({
			catalog: {categories: [], rules: []},
			management: {activeRulesVersionId: null, versions: []},
		});
		await manager._pLoad({preservedDraft: manager._draft});
		expect(manager._isPolicyRefreshRequired).toBe(false);
		expect(manager._isMutationUnavailable()).toBe(false);
	});

	it("ignores a policy load that started before offline and requires a post-reconnect load", async () => {
		const delayed = getDeferred();
		const originalManagement = {activeRulesVersionId: null, versions: []};
		const manager = getManager({
			_api: {pGetRulesPolicyManagement: jest.fn().mockReturnValueOnce(delayed.promise)},
			_management: originalManagement,
		});
		const loading = manager._pLoad({preservedDraft: manager._draft});
		manager._handleOffline();
		manager._handleOnline();
		delayed.resolve({
			catalog: {categories: [], rules: []},
			management: {activeRulesVersionId: "stale", versions: [{id: "stale"}]},
		});
		await loading;

		expect(manager._management).toBe(originalManagement);
		expect(manager._isPolicyRefreshRequired).toBe(true);
		expect(manager._isMutationUnavailable()).toBe(true);

		manager._api.pGetRulesPolicyManagement.mockResolvedValueOnce({
			catalog: {categories: [], rules: []},
			management: {activeRulesVersionId: null, versions: []},
		});
		await manager._pLoad({preservedDraft: manager._draft});
		expect(manager._isPolicyRefreshRequired).toBe(false);
		expect(manager._isMutationUnavailable()).toBe(false);
	});
});

describe("HubRulesPolicyManager historical preview", () => {
	let previousDocument;

	beforeEach(() => previousDocument = globalThis.document);
	afterEach(() => globalThis.document = previousDocument);

	it("upgrades historical advisory carry modes in a new publication draft", async () => {
		const historicalPolicy = createDefaultCampaignRulesPolicy();
		historicalPolicy.rules.find(rule => rule.id === "tgtt.carry-weight").mode = "advisory";
		historicalPolicy.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").mode = "advisory";
		const manager = getManager({
			_api: {
				pGetRulesPolicyManagement: jest.fn().mockResolvedValue({
					catalog: getPublicCampaignRulesCatalog(),
					contentCatalog: {sources: [], species: [], sourceEditions: {}},
					management: {
						activeRulesVersionId: "historical",
						versions: [{id: "historical", schemaVersion: 2, policy: historicalPolicy}],
					},
				}),
			},
		});

		await expect(manager._pLoad()).resolves.toBe(true);
		expect(manager._draft.rules.find(rule => rule.id === "tgtt.carry-weight").mode).toBe("enforced");
		expect(manager._draft.rules.find(rule => rule.id === "tgtt.encumbrance-tiers").mode).toBe("enforced");
	});

	it("previews and enables rollback to an exact compatibility-tolerant legacy policy", () => {
		const active = {
			id: "active",
			schemaVersion: 2,
			policy: createDefaultCampaignRulesPolicy(),
		};
		const legacy = {
			id: "legacy",
			schemaVersion: 1,
			policy: adaptLegacyCampaignRules({enableTgtt: false}),
		};
		const select = getElement({value: legacy.id});
		const output = getElement();
		const button = getElement({disabled: true});
		const elements = {
			"campaign-rules-history": select,
			"campaign-rules-rollback-review": output,
			"campaign-rules-rollback": button,
		};
		globalThis.document = {
			createElement: () => getElement(),
			createTextNode: text => ({textContent: text}),
			getElementById: id => elements[id] || null,
		};
		const manager = getManager({
			_management: {
				activeRulesVersionId: active.id,
				versions: [active, legacy],
			},
			_renderRollbackReview: HubRulesPolicyManager.prototype._renderRollbackReview,
		});

		manager._renderRollbackReview();

		expect(output.children.map(child => child.textContent).join(" ")).toContain("Thelemar rules: On to Off");
		expect(button.disabled).toBe(false);
	});
});

describe("HubRulesPolicyManager stash withdrawal opt-in (ADR 0021)", () => {
	let previousDocument;
	beforeEach(() => previousDocument = globalThis.document);
	afterEach(() => globalThis.document = previousDocument);

	const getLoadedManager = ({isStashSelfServiceWithdrawalsAvailable, activePolicy}) => getManager({
		_api: {
			pGetRulesPolicyManagement: jest.fn().mockResolvedValue({
				catalog: getPublicCampaignRulesCatalog({isStashSelfServiceWithdrawalsAvailable}),
				contentCatalog: {sources: [], species: [], sourceEditions: {}},
				management: {
					activeRulesVersionId: "active",
					versions: [{id: "active", schemaVersion: 2, policy: activePolicy}],
				},
			}),
		},
	});

	it("offers an explicit off-by-default toggle only when the server advertises the inventory catalog", async () => {
		const manager = getLoadedManager({
			isStashSelfServiceWithdrawalsAvailable: true,
			activePolicy: createDefaultCampaignRulesPolicy(),
		});
		await expect(manager._pLoad()).resolves.toBe(true);
		const selection = manager._draft.rules.find(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		expect(manager._draft.catalogVersion).toBe(CAMPAIGN_RULES_INVENTORY_CATALOG_VERSION);
		expect(selection).toEqual(expect.objectContaining({mode: "enforced", parameters: {enabled: false}}));

		const reviewList = getElement();
		const activate = getElement({disabled: true});
		const elements = {"campaign-rules-review-list": reviewList, "campaign-rules-activate": activate};
		globalThis.document = {
			createElement: () => getElement(),
			createTextNode: text => ({textContent: text}),
			getElementById: id => elements[id] || null,
		};
		manager._renderReview = HubRulesPolicyManager.prototype._renderReview;
		manager._renderReview();
		expect(reviewList.children).toHaveLength(0);
		expect(activate.disabled).toBe(true);

		const definition = manager._catalog.rules.find(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID);
		const row = manager._renderRule(definition);
		const input = row.children[2].children[0].children[0];
		expect(input.checked).toBe(false);
		input.checked = true;
		input.dispatch("change");
		expect(reviewList.children.map(child => child.children.map(part => part.textContent).join(" ")))
			.toEqual(["Self-service stash withdrawals Off to On"]);
		expect(activate.disabled).toBe(false);
	});

	it("never carries an enabled opt-in into a draft when the server stops advertising the inventory catalog", async () => {
		const manager = getLoadedManager({
			isStashSelfServiceWithdrawalsAvailable: false,
			activePolicy: withCampaignStashWithdrawalPolicy(createDefaultCampaignRulesPolicy(), {enabled: true}),
		});
		await expect(manager._pLoad()).resolves.toBe(true);
		expect(manager._draft.catalogVersion).toBe(1);
		expect(manager._draft.rules.some(rule => rule.id === CAMPAIGN_STASH_SELF_SERVICE_RULE_ID)).toBe(false);
	});
});

describe("HubRulesPolicyManager busy controls", () => {
	let previousDocument;

	beforeEach(() => previousDocument = globalThis.document);
	afterEach(() => globalThis.document = previousDocument);

	it.each(["publish", "rollback"])("disables every policy control during a slow %s", async operation => {
		const delayed = getDeferred();
		const controls = [
			getElement(),
			getElement(),
			getElement({disabled: true}),
		];
		const history = getElement({value: "legacy"});
		const root = getElement({
			querySelectorAll: jest.fn().mockReturnValue(controls),
		});
		globalThis.document = {getElementById: id => id === "campaign-rules-history" ? history : null};
		const manager = getManager({
			_root: root,
			_management: {activeRulesVersionId: "active", versions: []},
			_draft: createDefaultCampaignRulesPolicy(),
			_api: operation === "publish"
				? {pPublishRulesPolicy: jest.fn().mockReturnValue(delayed.promise)}
				: {pActivateRulesPolicyVersion: jest.fn().mockReturnValue(delayed.promise)},
			_pRefreshContext: jest.fn(),
			_pLoad: jest.fn().mockResolvedValue(true),
		});

		const pending = operation === "publish" ? manager._pPublish() : manager._pRollback();
		expect(controls.every(control => control.disabled)).toBe(true);
		expect(root.setAttribute).toHaveBeenCalledWith("aria-busy", "true");

		delayed.resolve({rulesVersion: {version: 2}});
		await pending;

		expect(manager._isBusy).toBe(false);
		expect(controls.map(control => control.disabled)).toEqual([false, false, true]);
		expect(root.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false");
	});

	it.each([
		["publish", "AUTH_REQUIRED"],
		["publish", "FORBIDDEN"],
		["publish", "CAMPAIGN_NOT_FOUND"],
		["rollback", "AUTH_REQUIRED"],
		["rollback", "FORBIDDEN"],
		["rollback", "CAMPAIGN_NOT_FOUND"],
	])("keeps every policy control read-only after %s loses access with %s", async (operation, code) => {
		const delayed = getDeferred();
		const controls = {
			catalogInput: getElement(),
			activate: getElement(),
			history: getElement({value: "legacy"}),
			rollback: getElement(),
		};
		const root = getElement({
			querySelectorAll: jest.fn().mockReturnValue(Object.values(controls)),
		});
		globalThis.document = {
			getElementById: id => id === "campaign-rules-history" ? controls.history : null,
		};
		const manager = getManager({
			_root: root,
			_management: {activeRulesVersionId: "active", versions: []},
			_draft: createDefaultCampaignRulesPolicy(),
			_api: operation === "publish"
				? {pPublishRulesPolicy: jest.fn().mockReturnValue(delayed.promise)}
				: {pActivateRulesPolicyVersion: jest.fn().mockReturnValue(delayed.promise)},
			_fnRenderError: jest.fn(() => {
				for (const control of Object.values(controls)) control.disabled = true;
			}),
		});

		const pending = operation === "publish" ? manager._pPublish() : manager._pRollback();
		manager._renderCatalog.mockClear();
		manager._renderHistory.mockClear();
		manager._renderReview.mockClear();
		delayed.reject(Object.assign(new Error(code), {code}));
		await pending;

		expect(manager._isReadOnlyAfterAccessChange).toBe(true);
		expect(manager._isMutationUnavailable()).toBe(true);
		expect(Object.values(controls).every(control => control.disabled)).toBe(true);
		expect(manager._renderCatalog).not.toHaveBeenCalled();
		expect(manager._renderHistory).not.toHaveBeenCalled();
		expect(manager._renderReview).not.toHaveBeenCalled();
	});

	it.each(["publish", "rollback"])("restores policy controls after an ordinary %s error", async operation => {
		const delayed = getDeferred();
		const controls = [
			getElement(),
			getElement(),
			getElement({disabled: true}),
		];
		const history = getElement({value: "legacy"});
		const root = getElement({
			querySelectorAll: jest.fn().mockReturnValue(controls),
		});
		globalThis.document = {getElementById: id => id === "campaign-rules-history" ? history : null};
		const manager = getManager({
			_root: root,
			_management: {activeRulesVersionId: "active", versions: []},
			_draft: createDefaultCampaignRulesPolicy(),
			_api: operation === "publish"
				? {pPublishRulesPolicy: jest.fn().mockReturnValue(delayed.promise)}
				: {pActivateRulesPolicyVersion: jest.fn().mockReturnValue(delayed.promise)},
		});

		const pending = operation === "publish" ? manager._pPublish() : manager._pRollback();
		delayed.reject(Object.assign(new Error("Service unavailable"), {code: "SERVICE_UNAVAILABLE"}));
		await pending;

		expect(manager._isReadOnlyAfterAccessChange).toBe(false);
		expect(controls.map(control => control.disabled)).toEqual([false, false, true]);
	});

	it.each(["publish", "rollback"])("does not overwrite terminal access status when %s reload loses access", async operation => {
		const controls = [
			getElement(),
			getElement(),
			getElement(),
		];
		const history = getElement({value: "legacy"});
		const root = getElement({
			querySelectorAll: jest.fn().mockReturnValue(controls),
		});
		globalThis.document = {getElementById: id => id === "campaign-rules-history" ? history : null};
		const mutationResult = {rulesVersion: {version: 2}};
		const manager = getManager({
			_root: root,
			_management: {activeRulesVersionId: "active", versions: []},
			_draft: createDefaultCampaignRulesPolicy(),
			_api: {
				pGetRulesPolicyManagement: jest.fn().mockRejectedValue(Object.assign(new Error("Access removed"), {code: "CAMPAIGN_NOT_FOUND"})),
				...(operation === "publish"
					? {pPublishRulesPolicy: jest.fn().mockResolvedValue(mutationResult)}
					: {pActivateRulesPolicyVersion: jest.fn().mockResolvedValue(mutationResult)}),
			},
			_pRefreshContext: jest.fn(),
			_fnRenderError: jest.fn(() => {
				for (const control of controls) control.disabled = true;
			}),
		});

		await (operation === "publish" ? manager._pPublish() : manager._pRollback());

		expect(manager._setStatus).toHaveBeenLastCalledWith(
			"The rules library could not be loaded. No campaign settings were changed.",
			true,
		);
		expect(manager._isReadOnlyAfterAccessChange).toBe(true);
		expect(controls.every(control => control.disabled)).toBe(true);
	});
});

describe("HubRulesPolicyManager peer-targeting switch", () => {
	let previousDocument;

	beforeEach(() => previousDocument = globalThis.document);
	afterEach(() => globalThis.document = previousDocument);

	function getEventElement (overrides = {}) {
		const listeners = {};
		return getElement({
			addEventListener (type, listener) { listeners[type] = listener; },
			dispatch (type) { listeners[type]?.(); },
			...overrides,
		});
	}

	function findControl (element, ruleId) {
		if (element?.attrs?.["data-campaign-rule-control"] === ruleId) return element;
		for (const child of element?.children || []) {
			const found = findControl(child, ruleId);
			if (found) return found;
		}
		return null;
	}

	function getPeerTargetingFixture (activePolicy) {
		const elements = {
			"campaign-rules-review-list": getElement(),
			"campaign-rules-review-empty": getElement(),
			"campaign-rules-validation": getElement(),
			"campaign-rules-activate": getElement({disabled: true}),
		};
		globalThis.document = {
			createElement: () => {
				const element = getEventElement({attrs: {}});
				element.setAttribute = (name, value) => element.attrs[name] = value;
				return element;
			},
			createTextNode: text => ({textContent: text}),
			getElementById: id => elements[id] || null,
		};
		const catalog = getPublicCampaignRulesCatalog();
		const manager = getManager({
			_catalog: catalog,
			_management: {activeRulesVersionId: "active", versions: [{id: "active", schemaVersion: 2, policy: activePolicy}]},
			_draft: structuredClone(activePolicy),
			_renderReview: HubRulesPolicyManager.prototype._renderReview,
		});
		const definition = catalog.rules.find(rule => rule.id === "peer-targeting.enabled");
		const control = findControl(manager._renderRule(definition), definition.id);
		return {manager, control, elements};
	}

	it("shows an absent (legacy) switch as On and publishes Off as a catalog-2 selection", () => {
		const {manager, control, elements} = getPeerTargetingFixture(createDefaultCampaignRulesPolicy());
		expect(control.checked).toBe(true);

		control.checked = false;
		control.dispatch("change");
		expect(manager._draft.catalogVersion).toBe(2);
		expect(manager._draft.rules.find(rule => rule.id === "peer-targeting.enabled"))
			.toEqual({id: "peer-targeting.enabled", ruleSchemaVersion: 1, mode: "enforced", parameters: {enabled: false}});
		expect(elements["campaign-rules-review-list"].children.map(child => child.children.map(part => part.textContent).join(" ")))
			.toEqual(["Peer targeting On to Off"]);
		expect(elements["campaign-rules-activate"].disabled).toBe(false);

		control.checked = true;
		control.dispatch("change");
		expect(manager._draft.catalogVersion).toBe(1);
		expect(manager._draft.rules.some(rule => rule.id === "peer-targeting.enabled")).toBe(false);
		expect(elements["campaign-rules-review-list"].children).toEqual([]);
		expect(elements["campaign-rules-activate"].disabled).toBe(true);
	});

	it("keeps a saved legacy Off value instead of silently dropping it", () => {
		const {manager, control, elements} = getPeerTargetingFixture(adaptLegacyCampaignRules({peerTargeting: false}));
		expect(control.checked).toBe(false);

		control.checked = true;
		control.dispatch("change");
		expect(manager._draft.rules.some(rule => rule.id === "peer-targeting.enabled")).toBe(false);
		expect(elements["campaign-rules-review-list"].children.map(child => child.children.map(part => part.textContent).join(" ")))
			.toEqual(["Peer targeting Off to On"]);
	});
});
