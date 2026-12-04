import fs from "node:fs";
import vm from "node:vm";
import {jest} from "@jest/globals";
import {HubApiError} from "../../../js/hub/hub-api-client.js";
import {SEMANTIC_TEMP_HP_GRANT_MAX} from "../../../js/hub/hub-semantic-operations.js";
import * as characterView from "../../../js/hub/hub-character-view.js";

const source = fs.readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");

function getSourceBetween (start, end) {
	const startIndex = source.indexOf(start);
	const endIndex = source.indexOf(end, startIndex);
	if (startIndex < 0 || endIndex < 0) throw new Error("Campaign effect handler source boundaries are missing.");
	return source.slice(startIndex, endIndex);
}

const modifierDeclarations = getSourceBetween(
	"\tconst actionType = document.getElementById(\"campaign-action-type\");",
	"\tlet namedModifierActionsAvailable = false;",
);

const DM_COUNTER_HELPERS = {
	getDmCounterOperation: characterView.getDmCounterOperation,
	getDmCounterStatusMessage: characterView.getDmCounterStatusMessage,
	isDmCounterActionType: characterView.isDmCounterActionType,
};

const DEFAULT_COUNTER_FIELDS = Object.freeze({
	inspiration: "true",
	exhaustionDelta: "1",
	resourceBinding: "feature_use:resource-ki",
	hitDie: "d8",
	deathSaveSuccesses: "0",
	deathSaveFailures: "0",
});

const EFFECT_GROUP_CAPABILITY = {
	mechanicsVersion: "hub-effect-mechanics-v1",
	groups: [
		{kind: "disease", name: "Filth Fever", source: "PHB", key: "disease:filth fever|phb"},
		{kind: "spell", name: "Aid", source: "XPHB", key: "spell:aid|xphb", castLevel: {min: 2, isRequired: true}},
	],
};

function createSubmission ({
	refreshError = null,
	changed = true,
	isRefreshCurrent = true,
	type = "damage",
	modifierCapability = true,
	effectGroupCapability = EFFECT_GROUP_CAPABILITY,
	activeEffectGroupKeys = [],
	condition = null,
	value = "3",
	effectGroupKey = "disease:filth fever|phb",
	castLevel = "",
	isSigningOut = false,
	dmTypedCapability = true,
	counterFields = {},
	createResult = null,
} = {}) {
	const counter = {...DEFAULT_COUNTER_FIELDS, ...counterFields};
	const control = (id, value, type = "text", checked = false) => ({id, value, type, checked, disabled: false});
	const formControls = [
		control("campaign-action-type", type, "select-one"),
		control("campaign-action-target", "character:synthetic-target", "select-one"),
		control("campaign-action-value", value, "number"),
		control("campaign-action-value-label", "Damage amount"),
		control("campaign-action-condition-field", ""),
		control("campaign-action-condition", condition ? "condition-uid" : "", "select-one"),
		control("campaign-action-slot-fields", ""),
		control("campaign-action-slot-level", "1", "select-one"),
		control("campaign-action-slot-amount", "1", "number"),
		control("campaign-action-modifier-fields", ""),
		control("campaign-action-modifier-target-field", ""),
		control("campaign-action-modifier-target", "modifier-1", "select-one"),
		control("campaign-action-modifier-details", ""),
		control("campaign-action-effect-group-field", ""),
		control("campaign-action-effect-group", effectGroupKey, "select-one"),
		control("campaign-action-effect-group-cast-level", castLevel, "select-one"),
		control("campaign-action-modifier-name", "DM blessing"),
		control("campaign-action-modifier-type", "skill:arcana", "select-one"),
		control("campaign-action-modifier-value", "2", "number"),
		control("campaign-action-modifier-note", "Private note"),
		control("campaign-action-modifier-conditional", "while studying"),
		control("campaign-action-modifier-duration", "until the next rest"),
		control("campaign-action-modifier-set-minimum", ""),
		control("campaign-action-modifier-bonus-die", ""),
		control("campaign-action-modifier-ability-mod", "", "select-one"),
		...[
			["enabled", true],
			["advantage", false],
			["disadvantage", false],
			["per-level", false],
			["proficiency", false],
			["half-proficiency", false],
		].map(([id, checked]) => control(`campaign-action-modifier-${id}`, "", "checkbox", checked)),
		control("campaign-action-counter-fields", ""),
		control("campaign-action-inspiration", counter.inspiration, "select-one"),
		control("campaign-action-exhaustion-delta", counter.exhaustionDelta, "number"),
		control("campaign-action-resource-binding", counter.resourceBinding, "select-one"),
		control("campaign-action-hit-die", counter.hitDie, "select-one"),
		control("campaign-action-death-save-successes", counter.deathSaveSuccesses, "number"),
		control("campaign-action-death-save-failures", counter.deathSaveFailures, "number"),
	];
	const fields = new Map(formControls.map(field => [field.id, field]));
	let submit;
	let isCurrent = true;
	let privateVisible = true;
	const form = {
		elements: formControls,
		addEventListener: (type, listener) => {
			if (type !== "submit") throw new Error("Unexpected campaign effect listener.");
			submit = listener;
		},
	};
	fields.set("campaign-action-form", form);
	const conceal = () => {
		isCurrent = false;
		privateVisible = false;
	};
	const context = {
		HubApiError,
		document: {getElementById: id => fields.get(id)},
		campaignAuthorizationErrorHandler: null,
		isSignOutCancellation: error => isSigningOut && error instanceof HubApiError && error.code === "REQUEST_ABORTED",
		isCampaignReloadRequired: false,
		captureProjectionAuthorization: () => () => isCurrent,
		setFormStatus: jest.fn(),
		pRunFormMutation: ({fnMutate}) => fnMutate("synthetic-command"),
		conditionCatalogByUid: new Map(condition ? [["condition-uid", condition]] : []),
		effectGroupCapability,
		getActiveTargetEffectGroupKeys: () => new Set(activeEffectGroupKeys),
		getErrorMessage: error => error.message,
		isMutationOutcomeUncertain: error => error.status >= 500,
		api: {pCreateStructuredAction: createResult || jest.fn().mockResolvedValue({operation: {changed}})},
		campaign: {},
		campaignId: "synthetic-campaign",
		session: {account: {id: "synthetic-account"}},
		targetCharacters: [],
		members: [],
		rosterRef: {current: []},
		namedModifierActionsAvailable: modifierCapability,
		dmTypedActionsAvailable: modifierCapability && dmTypedCapability,
		...DM_COUNTER_HELPERS,
		renderPendingActions: jest.fn(async () => {
			isCurrent = isRefreshCurrent;
			if (refreshError) throw refreshError;
		}),
		deferMutationUi: jest.fn(),
		concealCampaignAuthorization: jest.fn(conceal),
		concealInventoryAuthorization: jest.fn(conceal),
		showSignedOutAfterSessionExpiry: jest.fn(conceal),
		stopCampaignLiveUpdates: jest.fn(),
		renderError: jest.fn(),
		console: {error: jest.fn(), warn: jest.fn()},
	};
	// Execute the shipped listener and its real authorization dispatcher, not a duplicated handler.
	vm.runInNewContext(
		getSourceBetween("function getFormFingerprint (", "async function pRunFormMutation (")
		+ modifierDeclarations
		+ getSourceBetween("\tconst handleCampaignAuthorizationError = error => {", "\tbindHubActivityHistoryPagination({")
		+ getSourceBetween(
			"\tdocument.getElementById(\"campaign-action-form\")?.addEventListener(\"submit\"",
			"\tdocument.getElementById(\"campaign-xp-form\")?.addEventListener(\"submit\"",
		),
		context,
	);
	if (!submit) throw new Error("Campaign effect submit listener was not registered.");
	return {
		context,
		fields,
		isPrivateVisible: () => privateVisible,
		submit: () => submit({preventDefault: jest.fn(), currentTarget: form}),
	};
}

function createModifierRecoverySubmission ({
	firstError = new HubApiError({code: "SERVER_ERROR", status: 503}),
	onFirstRequest = null,
	type = "named_modifier_add",
	value = "",
} = {}) {
	const fields = new Map();
	let submit;
	let keyIndex = 0;
	const control = (id, value, type = "text") => ({id, value, type, checked: false, disabled: false});
	const form = {
		elements: [],
		addEventListener: (type, listener) => {
			if (type !== "submit") throw new Error("Unexpected campaign effect listener.");
			submit = listener;
		},
		querySelectorAll: () => [],
		setAttribute: () => {},
		removeAttribute: () => {},
	};
	const formFields = [
		control("campaign-action-type", type),
		control("campaign-action-target", "character:synthetic-target"),
		control("campaign-action-value", value),
		control("campaign-action-value-label", ""),
		control("campaign-action-condition-field", ""),
		control("campaign-action-condition", "", "select-one"),
		control("campaign-action-slot-fields", ""),
		control("campaign-action-slot-level", "1", "select-one"),
		control("campaign-action-slot-amount", "1"),
		control("campaign-action-modifier-fields", ""),
		control("campaign-action-modifier-target-field", ""),
		control("campaign-action-modifier-target", "modifier-1", "select-one"),
		control("campaign-action-modifier-details", ""),
		control("campaign-action-modifier-name", "DM blessing"),
		control("campaign-action-modifier-type", "skill:arcana"),
		control("campaign-action-modifier-value", "2"),
		control("campaign-action-modifier-note", "Original private note"),
		control("campaign-action-modifier-conditional", ""),
		control("campaign-action-modifier-duration", ""),
		control("campaign-action-modifier-set-minimum", ""),
		control("campaign-action-modifier-bonus-die", ""),
		control("campaign-action-modifier-ability-mod", ""),
		...["enabled", "advantage", "disadvantage", "per-level", "proficiency", "half-proficiency"].map(id => {
			const field = control(`campaign-action-modifier-${id}`, "", "checkbox");
			field.checked = id === "enabled";
			return field;
		}),
		control("campaign-action-counter-fields", ""),
		control("campaign-action-inspiration", "true", "select-one"),
		control("campaign-action-exhaustion-delta", "1"),
		control("campaign-action-resource-binding", "item_charge:wand-entry", "select-one"),
		control("campaign-action-hit-die", "d8", "select-one"),
		control("campaign-action-death-save-successes", "1"),
		control("campaign-action-death-save-failures", "2"),
	];
	form.elements = formFields;
	fields.set("campaign-action-form", form);
	for (const field of formFields) fields.set(field.id, field);
	const apiCall = jest.fn(async request => {
		if (apiCall.mock.calls.length === 1) {
			onFirstRequest?.(request);
			throw firstError;
		}
		return {operation: {changed: true}};
	});
	const context = {
		HubApiError,
		crypto: {randomUUID: () => `named-modifier-key-${++keyIndex}`},
		document: {getElementById: id => fields.get(id)},
		campaignAuthorizationErrorHandler: null,
		isCampaignReloadRequired: false,
		captureProjectionAuthorization: () => () => true,
		setFormStatus: jest.fn(),
		pRunFormMutation: undefined,
		conditionCatalogByUid: new Map(),
		api: {pCreateStructuredAction: apiCall},
		campaign: {},
		campaignId: "synthetic-campaign",
		session: {account: {id: "synthetic-account"}},
		targetCharacters: [],
		members: [],
		rosterRef: {current: []},
		namedModifierActionsAvailable: true,
		dmTypedActionsAvailable: true,
		...DM_COUNTER_HELPERS,
		renderPendingActions: jest.fn(async () => {}),
		deferMutationUi: jest.fn(),
		concealCampaignAuthorization: jest.fn(),
		concealInventoryAuthorization: jest.fn(),
		showSignedOutAfterSessionExpiry: jest.fn(),
		stopCampaignLiveUpdates: jest.fn(),
		renderError: jest.fn(),
		getErrorMessage: error => error.message,
		isMutationOutcomeUncertain: error => error.status >= 500,
		console: {error: jest.fn()},
	};
	vm.runInNewContext(
		getSourceBetween("function getFormFingerprint (", "async function pInitCampaignForms (")
		+ modifierDeclarations
		+ getSourceBetween("\tconst handleCampaignAuthorizationError = error => {", "\tbindHubActivityHistoryPagination({")
		+ getSourceBetween(
			"\tdocument.getElementById(\"campaign-action-form\")?.addEventListener(\"submit\"",
			"\tdocument.getElementById(\"campaign-xp-form\")?.addEventListener(\"submit\"",
		),
		context,
	);
	if (!submit) throw new Error("Campaign modifier recovery listener was not registered.");
	return {
		context,
		fields,
		submit: () => submit({preventDefault: jest.fn(), currentTarget: form}),
	};
}

describe("Campaign DM effect post-commit refresh", () => {
	it.each(["AUTH_REQUIRED", "FORBIDDEN", "CAMPAIGN_NOT_FOUND", "MEMBERSHIP_NOT_FOUND"])(
		"fences private campaign data when refresh returns %s after a committed effect",
		async code => {
			const error = new HubApiError({code, status: code === "AUTH_REQUIRED" ? 401 : 403});
			const fixture = createSubmission({refreshError: error});
			await fixture.submit();
			expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
			expect(fixture.context.concealInventoryAuthorization).toHaveBeenCalledTimes(code === "AUTH_REQUIRED" ? 1 : 0);
			expect(fixture.context.stopCampaignLiveUpdates).toHaveBeenCalledTimes(1);
			expect(fixture.context.renderError).toHaveBeenCalledWith(error, {isAuthorizationHandled: true});
			expect(fixture.isPrivateVisible()).toBe(false);
			expect(fixture.context.setFormStatus.mock.calls.some(([status]) => status.isError)).toBe(false);
			expect(fixture.context.console.error).not.toHaveBeenCalled();
		},
	);

	it("retains truthful committed success for a transient refresh failure without retrying the POST", async () => {
		const error = new HubApiError({code: "SERVER_ERROR", status: 503});
		const fixture = createSubmission({refreshError: error});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
		expect(fixture.context.renderError).not.toHaveBeenCalled();
		expect(fixture.context.stopCampaignLiveUpdates).not.toHaveBeenCalled();
		expect(fixture.isPrivateVisible()).toBe(true);
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: "Effect applied. Pending requests could not be refreshed; use Refresh to retry the read.",
		});
		expect(fixture.context.console.warn).toHaveBeenCalledWith("Effect committed but pending-action refresh failed:", error);
		expect(fixture.context.console.error).not.toHaveBeenCalled();
	});

	it("keeps an unexpected non-Hub refresh failure as a console error", async () => {
		const error = new TypeError("synthetic renderer failure");
		const fixture = createSubmission({refreshError: error});
		await fixture.submit();
		expect(fixture.context.renderError).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: "Effect applied. Pending requests could not be refreshed; use Refresh to retry the read.",
		});
		expect(fixture.context.console.error).toHaveBeenCalledWith("Effect committed but pending-action refresh failed:", error);
		expect(fixture.context.console.warn).not.toHaveBeenCalled();
	});

	it("keeps a refresh cancelled by sign-out quiet", async () => {
		const fixture = createSubmission({
			refreshError: new HubApiError({code: "REQUEST_ABORTED", status: 0}),
			isSigningOut: true,
		});
		await fixture.submit();
		expect(fixture.context.renderError).not.toHaveBeenCalled();
		expect(fixture.context.console.error).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message: "Effect applied."});
	});

	it("does not publish a stale refresh failure after another authorization fence wins", async () => {
		const fixture = createSubmission({
			refreshError: new HubApiError({code: "FORBIDDEN", status: 403}),
			isRefreshCurrent: false,
		});
		await fixture.submit();
		expect(fixture.context.renderError).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message: "Effect applied."});
	});

	it("records a valid no-op once and refreshes normally", async () => {
		const fixture = createSubmission({changed: false});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
		expect(fixture.context.renderPendingActions).toHaveBeenCalledTimes(1);
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: "Effect recorded; the character was already in that state.",
		});
		expect(fixture.fields.get("campaign-action-value").value).toBe("");
	});

	it.each([
		["named_modifier_add", "named_modifier.add", {modifier: {
			name: "DM blessing",
			type: "skill:arcana",
			value: 2,
			note: "Private note",
			conditional: "while studying",
			duration: "until the next rest",
			enabled: true,
			advantage: false,
			disadvantage: false,
			perLevel: false,
			proficiencyBonus: false,
			halfProficiency: false,
		}}],
		["named_modifier_update", "named_modifier.update", {modifierId: "modifier-1", updates: expect.any(Object)}],
		["named_modifier_remove", "named_modifier.remove", {modifierId: "modifier-1"}],
	])("submits the shipped structured action for %s", async (type, kind, expectedArguments) => {
		const fixture = createSubmission({type});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledWith(expect.objectContaining({
			campaignId: "synthetic-campaign",
			targetCharacterId: "synthetic-target",
			operation: {
				kind,
				version: 2,
				arguments: expectedArguments,
			},
		}));
	});

	it.each([
		["effect_group_apply", "effect_group.apply"],
		["effect_group_remove", "effect_group.remove"],
	])("submits only a curated group reference for %s, never its contents", async (type, kind) => {
		const fixture = createSubmission({type});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledWith({
			campaignId: "synthetic-campaign",
			targetCharacterId: "synthetic-target",
			idempotencyKey: "synthetic-command",
			operation: {
				kind,
				version: 2,
				arguments: {
					group: {kind: "disease", ref: {name: "Filth Fever", source: "PHB"}},
					mechanicsVersion: "hub-effect-mechanics-v1",
				},
			},
		});
	});

	it("submits Aid's spell level as the only curated choice", async () => {
		const fixture = createSubmission({type: "effect_group_apply", effectGroupKey: "spell:aid|xphb", castLevel: "4"});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledWith(expect.objectContaining({
			operation: {
				kind: "effect_group.apply",
				version: 2,
				arguments: {
					group: {kind: "spell", ref: {name: "Aid", source: "XPHB"}},
					mechanicsVersion: "hub-effect-mechanics-v1",
					choice: {castLevel: 4},
				},
			},
		}));
		for (const castLevel of ["1", "10", ""]) {
			const invalid = createSubmission({type: "effect_group_apply", effectGroupKey: "spell:aid|xphb", castLevel});
			await invalid.submit();
			expect(invalid.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		}
		const removal = createSubmission({type: "effect_group_remove", effectGroupKey: "spell:aid|xphb", castLevel: "4"});
		await removal.submit();
		expect(removal.context.api.pCreateStructuredAction.mock.calls[0][0].operation.arguments).not.toHaveProperty("choice");
	});

	it("submits a bounded DM temporary hit point grant", async () => {
		const fixture = createSubmission({type: "hp_temp_grant", value: "8"});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledWith({
			campaignId: "synthetic-campaign",
			targetCharacterId: "synthetic-target",
			idempotencyKey: "synthetic-command",
			operation: {kind: "hp.temp_grant", version: 2, arguments: {amount: 8}},
		});
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message: "Temporary hit points granted."});
		for (const value of ["0", "2.5", "-3", `${SEMANTIC_TEMP_HP_GRANT_MAX + 1}`, "abc"]) {
			const invalid = createSubmission({type: "hp_temp_grant", value});
			await invalid.submit();
			expect(invalid.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		}
		const boundary = createSubmission({type: "hp_temp_grant", value: `${SEMANTIC_TEMP_HP_GRANT_MAX}`});
		await boundary.submit();
		expect(boundary.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
		const unsupported = createSubmission({type: "hp_temp_grant", value: "8", modifierCapability: false});
		await unsupported.submit();
		expect(unsupported.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
	});

	it("refuses a curated effect the server did not advertise", async () => {
		const fixture = createSubmission({type: "effect_group_apply", effectGroupCapability: null});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
	});

	it("routes removal of a disease marker with linked effects to Remove curated effect", async () => {
		const condition = {name: "Filth Fever", source: "PHB"};
		const linked = createSubmission({type: "condition_remove", condition, activeEffectGroupKeys: ["disease:filth fever|phb"]});
		await linked.submit();
		expect(linked.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		expect(linked.context.setFormStatus).toHaveBeenCalledWith(expect.objectContaining({
			message: expect.stringContaining("use Remove curated effect"),
			isError: true,
		}));

		const unlinked = createSubmission({type: "condition_remove", condition});
		await unlinked.submit();
		expect(unlinked.context.api.pCreateStructuredAction).toHaveBeenCalledWith(expect.objectContaining({
			operation: {kind: "condition.remove", version: 1, arguments: {condition}},
		}));
	});

	it("refuses custom modifier submission when the server does not advertise the capability", async () => {
		const fixture = createSubmission({type: "named_modifier_add", modifierCapability: false});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus.mock.calls.some(([status]) => status.isError)).toBe(true);
	});

	it("retries an uncertain modifier request with the exact body/key and keeps a newer draft editable", async () => {
		const fixture = createModifierRecoverySubmission();
		await fixture.submit();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: expect.stringContaining("retry sends the exact original request and key."),
			isError: true,
		});
		const firstRequest = fixture.context.api.pCreateStructuredAction.mock.calls[0][0];
		expect(firstRequest.operation.arguments.modifier.note).toBe("Original private note");
		expect(firstRequest.idempotencyKey).toBe("named-modifier-key-1");

		fixture.fields.get("campaign-action-modifier-note").value = "Newer unsent draft";
		await fixture.submit();
		const retryRequest = fixture.context.api.pCreateStructuredAction.mock.calls[1][0];
		expect(retryRequest).toEqual(firstRequest);
		expect(fixture.fields.get("campaign-action-modifier-note").value).toBe("Newer unsent draft");

		await fixture.submit();
		const nextIntent = fixture.context.api.pCreateStructuredAction.mock.calls[2][0];
		expect(nextIntent.operation.arguments.modifier.note).toBe("Newer unsent draft");
		expect(nextIntent.idempotencyKey).not.toBe(firstRequest.idempotencyKey);
	});

	it("retires a definitive same-scope rejection after projection freshness changes without replacing a newer draft", async () => {
		let isCurrent = true;
		const fixture = createModifierRecoverySubmission({
			firstError: new HubApiError({code: "REVISION_CONFLICT", status: 409}),
			onFirstRequest: () => { isCurrent = false; },
		});
		fixture.context.captureProjectionAuthorization = () => () => isCurrent;
		await fixture.submit();

		fixture.fields.get("campaign-action-modifier-note").value = "Newer unsent draft";
		isCurrent = true;
		await fixture.submit();
		const correctedRequest = fixture.context.api.pCreateStructuredAction.mock.calls[1][0];
		expect(correctedRequest.operation.arguments.modifier.note).toBe("Newer unsent draft");
		expect(correctedRequest.idempotencyKey).not.toBe("named-modifier-key-1");
		expect(fixture.fields.get("campaign-action-modifier-note").value).toBe("Newer unsent draft");
	});
});

describe("Campaign DM counter actions (r18 counter pack)", () => {
	const expectSubmittedOperation = (fixture, operation) => {
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledWith({
			campaignId: "synthetic-campaign",
			targetCharacterId: "synthetic-target",
			idempotencyKey: "synthetic-command",
			operation,
		});
	};

	it.each([
		["hp_temp_set", {value: "12"}, {kind: "hp.temp_set", version: 2, arguments: {amount: 12}}],
		["hp_temp_set", {value: "0"}, {kind: "hp.temp_set", version: 2, arguments: {amount: 0}}],
		["inspiration_set", {counterFields: {inspiration: "true"}}, {kind: "inspiration.set", version: 2, arguments: {value: true}}],
		["inspiration_set", {counterFields: {inspiration: "false"}}, {kind: "inspiration.set", version: 2, arguments: {value: false}}],
		["exhaustion_adjust", {counterFields: {exhaustionDelta: "-2"}}, {kind: "exhaustion.adjust", version: 2, arguments: {delta: -2}}],
		["resource_spend", {value: "2", counterFields: {resourceBinding: "feature_use:resource-ki"}}, {kind: "resource.spend", version: 2, arguments: {binding: {kind: "feature_use", id: "resource-ki"}, amount: 2}}],
		["resource_restore", {value: "1", counterFields: {resourceBinding: "item_charge:entry:with:colons"}}, {kind: "resource.restore", version: 2, arguments: {binding: {kind: "item_charge", id: "entry:with:colons"}, amount: 1}}],
		["pact_slot_spend", {value: "1"}, {kind: "pact_slot.spend", version: 2, arguments: {amount: 1}}],
		["pact_slot_restore", {value: "4"}, {kind: "pact_slot.restore", version: 2, arguments: {amount: 4}}],
		["hit_dice_spend", {value: "2", counterFields: {hitDie: "d10"}}, {kind: "hit_dice.spend", version: 2, arguments: {die: "d10", amount: 2}}],
		["hit_dice_restore", {value: "20", counterFields: {hitDie: "d6"}}, {kind: "hit_dice.restore", version: 2, arguments: {die: "d6", amount: 20}}],
		["death_save_set", {counterFields: {deathSaveSuccesses: "2", deathSaveFailures: "3"}}, {kind: "death_save.set", version: 2, arguments: {successes: 2, failures: 3}}],
	])("submits the exact %s counter operation", async (type, options, operation) => {
		const fixture = createSubmission({type, ...options});
		await fixture.submit();
		expectSubmittedOperation(fixture, operation);
		expect(fixture.context.setFormStatus.mock.calls.some(([status]) => status.isError)).toBe(false);
	});

	it.each([
		["hp_temp_set", {value: "-1"}],
		["hp_temp_set", {value: "201"}],
		["hp_temp_set", {value: "2.5"}],
		["hp_temp_set", {value: ""}],
		["inspiration_set", {counterFields: {inspiration: ""}}],
		["exhaustion_adjust", {counterFields: {exhaustionDelta: "0"}}],
		["exhaustion_adjust", {counterFields: {exhaustionDelta: "11"}}],
		["exhaustion_adjust", {counterFields: {exhaustionDelta: "-11"}}],
		["exhaustion_adjust", {counterFields: {exhaustionDelta: "1.5"}}],
		["resource_spend", {value: "0"}],
		["resource_spend", {value: "101"}],
		["resource_spend", {value: "1", counterFields: {resourceBinding: ""}}],
		["resource_restore", {value: "1", counterFields: {resourceBinding: "spell_slot:1"}}],
		["resource_restore", {value: "1", counterFields: {resourceBinding: "feature_use:"}}],
		["pact_slot_spend", {value: "0"}],
		["pact_slot_restore", {value: "5"}],
		["hit_dice_spend", {value: "21"}],
		["hit_dice_spend", {value: "0"}],
		["hit_dice_restore", {value: "1", counterFields: {hitDie: "d20"}}],
		["death_save_set", {counterFields: {deathSaveSuccesses: "4"}}],
		["death_save_set", {counterFields: {deathSaveFailures: "-1"}}],
		["death_save_set", {counterFields: {deathSaveFailures: ""}}],
	])("refuses invalid %s input %j without a request", async (type, options) => {
		const fixture = createSubmission({type, ...options});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith(expect.objectContaining({
			formId: "campaign-action-form",
			message: expect.any(String),
			isError: true,
		}));
	});

	it.each([
		["hp_temp_set", {dmTypedCapability: false}],
		["death_save_set", {dmTypedCapability: false}],
		["resource_spend", {modifierCapability: false}],
	])("refuses %s when the server does not advertise DM typed actions", async (type, options) => {
		const fixture = createSubmission({type, value: "1", ...options});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).not.toHaveBeenCalled();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith(expect.objectContaining({
			message: expect.stringContaining("does not support DM counter actions"),
			isError: true,
		}));
	});

	it("keeps existing modifier actions available without the counter capability", async () => {
		const fixture = createSubmission({type: "hp_temp_grant", value: "5", dmTypedCapability: false});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
	});

	it.each([
		["hp_temp_set", {value: "7"}, "Temporary hit points set to 7."],
		["hp_temp_set", {value: "0"}, "Temporary hit points cleared."],
		["inspiration_set", {counterFields: {inspiration: "true"}}, "Inspiration given."],
		["inspiration_set", {counterFields: {inspiration: "false"}}, "Inspiration removed."],
		["exhaustion_adjust", {}, "Exhaustion adjusted."],
		["resource_spend", {value: "1"}, "Resource uses spent."],
		["resource_restore", {value: "1"}, "Resource uses restored."],
		["pact_slot_spend", {value: "1"}, "Pact slots spent."],
		["pact_slot_restore", {value: "1"}, "Pact slots restored."],
		["hit_dice_spend", {value: "1"}, "Hit dice spent."],
		["hit_dice_restore", {value: "1"}, "Hit dice restored."],
		["death_save_set", {}, "Death saves set."],
	])("reports %s success with bounded copy", async (type, options, message) => {
		const fixture = createSubmission({type, ...options});
		await fixture.submit();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message});
	});

	it("reports an accepted counter no-op as already at that value", async () => {
		const fixture = createSubmission({type: "inspiration_set", changed: false});
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction).toHaveBeenCalledTimes(1);
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: "No change: the character was already at that value.",
		});
	});

	it.each([
		["OPERATION_STATE_INVALID", "That resource or counter is unavailable on this character. Nothing was applied. Reload the character and choose again."],
		["RESOURCE_INSUFFICIENT", "The character does not have enough of that to spend. Nothing was applied."],
	])("explains a definitive %s counter refusal without enumerating state", async (code, message) => {
		const createResult = jest.fn().mockRejectedValue(new HubApiError({code, status: 409, message: "server detail"}));
		const fixture = createSubmission({type: "resource_spend", value: "3", createResult});
		await fixture.submit();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message, isError: true});
	});

	it("retries an uncertain counter request with the exact body and key, then uses a new key for the next intent", async () => {
		const fixture = createModifierRecoverySubmission({type: "resource_spend", value: "2"});
		await fixture.submit();
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-action-form",
			message: expect.stringContaining("retry sends the exact original request and key."),
			isError: true,
		});
		const firstRequest = fixture.context.api.pCreateStructuredAction.mock.calls[0][0];
		expect(firstRequest).toEqual({
			campaignId: "synthetic-campaign",
			targetCharacterId: "synthetic-target",
			idempotencyKey: "named-modifier-key-1",
			operation: {kind: "resource.spend", version: 2, arguments: {binding: {kind: "item_charge", id: "wand-entry"}, amount: 2}},
		});

		fixture.fields.get("campaign-action-value").value = "3";
		await fixture.submit();
		expect(fixture.context.api.pCreateStructuredAction.mock.calls[1][0]).toEqual(firstRequest);
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({formId: "campaign-action-form", message: "Resource uses spent."});
		expect(fixture.fields.get("campaign-action-value").value).toBe("3");

		await fixture.submit();
		const nextIntent = fixture.context.api.pCreateStructuredAction.mock.calls[2][0];
		expect(nextIntent.operation.arguments.amount).toBe(3);
		expect(nextIntent.idempotencyKey).not.toBe(firstRequest.idempotencyKey);
	});
});

describe("DM counter option derivation", () => {
	it("lists feature-use resources and charged inventory entries with current and maximum", () => {
		const options = characterView.getDmCounterResourceOptions({
			resources: [
				{id: "resource-ki", name: "Ki Points", current: 3, max: 5},
				{id: "resource-broken", name: "Broken", current: 6, max: 5},
				{id: "resource-fraction", name: "Fraction", current: 1.5, max: 2},
				{id: "", name: "Unnamed id", current: 1, max: 1},
				{id: 42, name: "Numeric id", current: 0, max: 1},
			],
			inventory: [
				{id: "wand-entry", item: {name: "Wand of Magic Missiles", charges: 7, chargesCurrent: 4}},
				{id: "staff-entry", item: {name: "Staff", charges: 10}},
				{id: "rope-entry", item: {name: "Rope"}},
				{id: "uncharged-entry", item: {name: "Empty", charges: 0}},
				{id: "wand-entry", item: {name: "Duplicate", charges: 3}},
			],
		});
		expect(options).toEqual([
			{value: "feature_use:resource-ki", label: "Ki Points (3/5)"},
			{value: "feature_use:42", label: "Numeric id (0/1)"},
			{value: "item_charge:staff-entry", label: "Staff charges (10/10)"},
		]);
	});

	it("tolerates missing or malformed character data", () => {
		expect(characterView.getDmCounterResourceOptions(null)).toEqual([]);
		expect(characterView.getDmCounterResourceOptions({resources: "nope", inventory: {}})).toEqual([]);
	});

	it("labels hit dice the target has with their pool", () => {
		expect(characterView.getDmCounterHitDieOptions({hitDice: {d8: {current: 3, max: 5}, d20: {current: 1, max: 1}}})).toEqual([
			{value: "d6", label: "d6"},
			{value: "d8", label: "d8 (3/5)"},
			{value: "d10", label: "d10"},
			{value: "d12", label: "d12"},
		]);
	});
});
