import fs from "node:fs";
import vm from "node:vm";
import {jest} from "@jest/globals";
import {HubApiError, isMutationOutcomeUncertain} from "../../../js/hub/hub-api-client.js";
import {
	getOrStageAwardMutationDraft,
	isPartyStashAwardCompatibilityError,
	parseAwardMutationDraft,
} from "../../../js/hub/hub-item-award.js";

const source = fs.readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");

function getSourceBetween (start, end) {
	const startIndex = source.indexOf(start);
	const endIndex = source.indexOf(end, startIndex);
	if (startIndex < 0 || endIndex < 0) throw new Error("Item-award handler source boundaries are missing.");
	return source.slice(startIndex, endIndex);
}

function createControl () {
	return {disabled: false, textContent: "", dataset: {}};
}

function createAwardSubmission () {
	const storage = new Map();
	const form = {
		_hubMutationKey: null,
		_hubMutationFingerprint: null,
		querySelectorAll: () => [],
		setAttribute: () => {},
		removeAttribute: () => {},
		addEventListener: (type, listener) => {
			if (type !== "submit") throw new Error("Unexpected item-award listener.");
			form._submit = listener;
		},
	};
	let generation = 0;
	let submission = {
		source: {kind: "catalog", item: {name: "Torch", source: "PHB"}},
		targetCharacterIds: ["character-a"],
		quantity: 1,
		note: null,
	};
	const deferred = [];
	const itemAward = {
		getSubmission: () => structuredClone(submission),
		setPending: jest.fn(),
		setRecoveryDraft: jest.fn(),
		onSuccess: jest.fn(),
		focusPrimary: jest.fn(),
	};
	const api = {
		pAwardItems: jest.fn(async ({idempotencyKey, ...body}) => {
			if (api.isAdvanceGenerationOnReply) generation++;
			return {
				awardId: `award-${idempotencyKey}`,
				source: {kind: body.source.kind, item: body.source.item},
				targets: (body.targetCharacterIds || []).map(characterId => ({characterId})),
			};
		}),
		isAdvanceGenerationOnReply: false,
	};
	let keyIndex = 0;
	const context = {
		HubApiError,
		HUB_COMMAND_REPLAY_WINDOW_MS: 60_000,
		Date,
		Map,
		JSON,
		TypeError,
		Error,
		crypto: {randomUUID: () => `key-${++keyIndex}`},
		sessionStorage: {
			getItem: key => storage.get(key) ?? null,
			setItem: (key, value) => storage.set(key, value),
			removeItem: key => storage.delete(key),
		},
		document: {getElementById: id => (id === "campaign-item-form" ? form : createControl())},
		isCampaignReloadRequired: false,
		session: {account: {id: "dm-account"}},
		campaignId: "campaign",
		currentContext: {rulesVersion: {id: "rules-1"}},
		itemAward,
		api,
		captureProjectionAuthorization: () => {
			const captured = generation;
			return () => generation === captured;
		},
		deferMutationUi: jest.fn(entry => deferred.push(entry)),
		pRefreshTransferState: jest.fn(async () => ({isFenced: false})),
		pFindAwardEventByCommandId: jest.fn(),
		setFormStatus: jest.fn(),
		renderError: jest.fn(),
		getOrStageAwardMutationDraft,
		isPartyStashAwardCompatibilityError,
		isPartyStashAwardTargetSupported: () => true,
		isMutationOutcomeUncertain,
		parseAwardMutationDraft,
	};
	// Execute the shipped draft storage, mutation runner, and listener rather than a duplicated handler.
	vm.runInNewContext(
		[
			getSourceBetween("function getAwardDraftStorageKey (", "async function pFindAwardEventByCommandId ("),
			getSourceBetween("async function pRunFormMutation (", "async function pInitCampaignForms ("),
			getSourceBetween("\tconst itemAwardForm = document.getElementById(\"campaign-item-form\");", "\tlet restoredAwardDraft = null;"),
			"const itemAwardSubmissionForm = itemAwardForm;",
			getSourceBetween(
				"\titemAwardSubmissionForm?.addEventListener(\"submit\"",
				"\tdocument.getElementById(\"campaign-transfer-form\")?.addEventListener(\"submit\"",
			),
		].join("\n"),
		context,
	);
	if (!form._submit) throw new Error("Item-award submit listener was not registered.");
	return {
		api,
		context,
		deferred,
		form,
		itemAward,
		storage,
		setSubmission: next => { submission = next; },
		submit: () => form._submit({preventDefault: jest.fn(), currentTarget: form}),
	};
}

describe("Campaign item-award submission settlement", () => {
	it("settles a committed award whose reply lost the projection fence before sending a different award", async () => {
		const fixture = createAwardSubmission();
		fixture.api.isAdvanceGenerationOnReply = true;
		await fixture.submit();
		expect(fixture.api.pAwardItems).toHaveBeenCalledTimes(1);
		const firstCall = fixture.api.pAwardItems.mock.calls[0][0];

		// The confirmed commit releases its recovery draft and defers success to the current generation.
		expect(fixture.storage.size).toBe(0);
		expect(fixture.form._hubAwardMutationDraft).toBeUndefined();
		expect(fixture.form._hubMutationKey).toBeNull();
		expect(fixture.form._hubMutationFingerprint).toBeNull();
		expect(fixture.itemAward.onSuccess).not.toHaveBeenCalled();
		expect(fixture.deferred).toHaveLength(1);
		// The composer stays locked, but never as a retry of the committed command, until success UI applies.
		expect(fixture.itemAward.setPending).not.toHaveBeenCalledWith(false);
		expect(fixture.itemAward.setPending).not.toHaveBeenCalledWith(true, {isRetry: true});
		fixture.deferred[0].fnApply();
		expect(fixture.itemAward.setPending).toHaveBeenLastCalledWith(false);
		expect(fixture.itemAward.onSuccess).toHaveBeenCalledWith(expect.objectContaining({awardId: `award-${firstCall.idempotencyKey}`}));
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-item-form",
			message: "1 × Torch awarded to 1 character.",
		});

		fixture.api.isAdvanceGenerationOnReply = false;
		fixture.setSubmission({
			source: {kind: "catalog", item: {name: "Rope, Hempen (50 feet)", source: "PHB"}},
			targetCharacterIds: ["character-b"],
			quantity: 3,
			note: "Second award",
		});
		await fixture.submit();
		expect(fixture.api.pAwardItems).toHaveBeenCalledTimes(2);
		const secondCall = fixture.api.pAwardItems.mock.calls[1][0];
		expect(secondCall.idempotencyKey).not.toBe(firstCall.idempotencyKey);
		expect(secondCall).toMatchObject({
			source: {kind: "catalog", item: {name: "Rope, Hempen (50 feet)", source: "PHB"}},
			targetCharacterIds: ["character-b"],
			quantity: 3,
			note: "Second award",
		});
		expect(fixture.context.setFormStatus).toHaveBeenLastCalledWith({
			formId: "campaign-item-form",
			message: "3 × Rope, Hempen (50 feet) awarded to 1 character.",
		});
		expect(fixture.storage.size).toBe(0);
	});
});
