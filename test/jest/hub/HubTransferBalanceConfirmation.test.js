import fs from "node:fs";
import vm from "node:vm";
import {jest} from "@jest/globals";
import {HubApiError} from "../../../js/hub/hub-api-client.js";

const source = fs.readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");

function getSourceBetween (start, end) {
	const startIndex = source.indexOf(start);
	const endIndex = source.indexOf(end, startIndex);
	if (startIndex < 0 || endIndex < 0) throw new Error(`Transfer handler source boundary is missing: ${start}`);
	return source.slice(startIndex, endIndex);
}

const CURRENCY_TYPES = ["cp", "sp", "ep", "gp", "pp"];
const SUCCESS_MESSAGE = "Transfer reserved. The recipient can accept it from the campaign inbox.";

function createElement ({value = "", tagName = "div"} = {}) {
	const listeners = new Map();
	return {
		tagName,
		value,
		disabled: false,
		dataset: {},
		className: "",
		_text: "",
		children: [],
		get textContent () {
			return this.children.length
				? this.children.map(child => child.textContent).join("")
				: this._text;
		},
		set textContent (text) {
			this.children = [];
			this._text = text;
		},
		classList: {add: () => {}, toggle: () => {}},
		replaceChildren (...children) {
			this.children = children;
			this._text = "";
		},
		append (...children) {
			this.children.push(...children);
		},
		addEventListener: (type, listener) => listeners.set(type, listener),
		click: () => listeners.get("click")?.(),
	};
}

function createTransferSubmission ({isFencedOnReply = false, isFencedOnRefresh = false} = {}) {
	let generation = 0;
	const submit = createElement({tagName: "button"});
	const status = createElement();
	const controls = {
		"campaign-transfer-form-status": status,
		"campaign-transfer-source": createElement({value: "character:rowan"}),
		"campaign-transfer-target": createElement({value: "character:guide"}),
		"campaign-transfer-entry": Object.assign(createElement({value: "rations"}), {
			selectedOptions: [{dataset: {quantity: "5"}}],
		}),
		"campaign-transfer-quantity": createElement({value: "1"}),
		...Object.fromEntries(CURRENCY_TYPES.map(type => [`campaign-transfer-${type}`, createElement({value: type === "gp" ? "2" : "0"})])),
	};
	const form = {
		isConnected: true,
		querySelector: selector => (selector === "button[type='submit']" ? submit : null),
		querySelectorAll: selector => (selector === "button[type='submit']" ? [submit] : [submit]),
		setAttribute: () => {},
		removeAttribute: () => {},
		addEventListener: (type, listener) => {
			if (type !== "submit") throw new Error("Unexpected transfer listener.");
			form._submit = listener;
		},
	};
	const document = {
		getElementById: id => (id === "campaign-transfer-form" ? form : controls[id] || null),
		createElement: tagName => createElement({tagName}),
		createTextNode: text => ({textContent: text}),
	};
	const api = {
		pProposeTransfer: jest.fn(async request => {
			if (isFencedOnReply) generation++;
			return {transfer: {id: "transfer-1", status: "reserved", sourceKind: "character", payload: request.payload}};
		}),
	};
	const pRefreshTransferState = jest.fn(async () => {
		if (isFencedOnRefresh && pRefreshTransferState.mock.calls.length === 1) {
			generation++;
			return {pendingTransferIds: [], isFenced: true};
		}
		return {pendingTransferIds: []};
	});
	const requestProjectionRefresh = jest.fn();
	const context = {
		HubApiError,
		CURRENCY_TYPES,
		Number,
		Object,
		Error,
		TypeError,
		Map,
		JSON,
		crypto: {randomUUID: () => "key-1"},
		document,
		isCampaignReloadRequired: false,
		isDm: false,
		session: {account: {id: "player-account"}},
		campaignId: "campaign",
		characters: [],
		partyInventory: null,
		targetCharacters: [],
		transferResolutionDrafts: null,
		transferProposalDrafts: {
			get: () => null,
			stage: ({request}) => request,
			clear: jest.fn(),
			isReplayable: () => true,
		},
		api,
		getProjectionAuthorizationGeneration: () => generation,
		requestProjectionRefresh,
		pRefreshTransferState,
		getFormFingerprint: () => "fingerprint",
		getTransferContainer: () => ({currency: {gp: 10}}),
		shouldAutoResolveTransfer: () => false,
		isTransferOutcomeUncertain: () => false,
		getInventoryTransferStatusMessage: () => SUCCESS_MESSAGE,
		setTransferProposalControls: jest.fn(),
		setTransferProposalReplayExpired: jest.fn(),
		pResolveTransferFromDraft: jest.fn(),
		getErrorMessage: error => error.message,
		renderError: jest.fn(),
		setHidden: () => {},
	};
	// Execute the shipped mutation runner, status helpers, deferral closure, and submit listener.
	vm.runInNewContext(
		[
			getSourceBetween("function setFormStatus (", "function setTransferProposalReplayExpired ("),
			getSourceBetween("async function pRunFormMutation (", "async function pInitCampaignForms ("),
			getSourceBetween("\tconst captureProjectionAuthorization = () => {", "\tconst inviteForm = document.getElementById(\"campaign-invite-form\");"),
			getSourceBetween(
				"\tdocument.getElementById(\"campaign-transfer-form\")?.addEventListener(\"submit\"",
				"\tsetHidden(document.getElementById(\"campaign-dm-grants\"), !isDm);",
			),
			"globalThis.flushDeferredMutationUi = flushDeferredMutationUi;",
			// Without the settlement hook a failed live refresh has no transfer-scoped effect at all.
			"globalThis.settleTransferBalanceConfirmation = typeof settleTransferBalanceConfirmation === \"function\" ? settleTransferBalanceConfirmation : () => {};",
		].join("\n"),
		context,
	);
	if (!form._submit) throw new Error("Transfer submit listener was not registered.");
	return {
		context,
		controls,
		form,
		status,
		submit,
		pRefreshTransferState,
		requestProjectionRefresh,
		fnSubmit: () => form._submit({preventDefault: jest.fn(), currentTarget: form}),
		getRetry: () => status.children.find(child => child.textContent === "Retry latest balances"),
	};
}

async function expectTransferScopedRecovery (fixture) {
	const retry = fixture.getRetry();
	expect(retry).toBeDefined();
	expect(retry.dataset.hubProjectionRecoveryControl).toBe("true");
	expect(fixture.status.textContent).toBe(`${SUCCESS_MESSAGE} The latest balances could not be loaded. Retry latest balances`);
	expect(fixture.submit.disabled).toBe(true);

	await retry.click();
	expect(fixture.pRefreshTransferState).toHaveBeenLastCalledWith(expect.objectContaining({fnIsCurrent: expect.any(Function)}));
	expect(fixture.status.textContent).toBe("Latest balances loaded. You can send another transfer.");
	expect(fixture.submit.disabled).toBe(false);
}

describe("Campaign transfer balance confirmation across the projection fence", () => {
	it("keeps transfer-scoped recovery when the submit refresh is fenced and the live refresh then fails", async () => {
		const fixture = createTransferSubmission({isFencedOnRefresh: true});
		await fixture.fnSubmit();
		expect(fixture.status.textContent).toBe(SUCCESS_MESSAGE);
		// The fenced balance refresh hands confirmation to the live refresh it waits behind.
		expect(fixture.requestProjectionRefresh).toHaveBeenCalled();

		fixture.context.settleTransferBalanceConfirmation({isLoaded: false});
		await expectTransferScopedRecovery(fixture);
	});

	it("surfaces a committed transfer deferred behind the fence when the live refresh fails first", async () => {
		const fixture = createTransferSubmission({isFencedOnReply: true});
		// The fence captured the submitted amounts before the reply arrived.
		fixture.form._hubProjectionTransferDraft = {currency: {cp: "0", sp: "0", ep: "0", gp: "2", pp: "0"}};
		fixture.form._hubProjectionControlStates = new Map();
		await fixture.fnSubmit();
		expect(fixture.status.textContent).toBe("");
		expect(fixture.pRefreshTransferState).not.toHaveBeenCalled();

		fixture.context.settleTransferBalanceConfirmation({isLoaded: false});
		// The committed amounts are cleared so balance recovery cannot resend them as a new draft.
		expect(fixture.controls["campaign-transfer-gp"].value).toBe("0");
		expect(fixture.form._hubProjectionTransferDraft.currency.gp).toBe("0");
		delete fixture.form._hubProjectionControlStates;
		await expectTransferScopedRecovery(fixture);

		// The failure replaced the queued success UI, so a later flush cannot overwrite a new draft.
		fixture.controls["campaign-transfer-gp"].value = "4";
		fixture.context.flushDeferredMutationUi();
		expect(fixture.controls["campaign-transfer-gp"].value).toBe("4");
		expect(fixture.status.textContent).toBe("Latest balances loaded. You can send another transfer.");
	});

	it("lets a successful live refresh confirm the deferred transfer without later surfacing a failure", async () => {
		const fixture = createTransferSubmission({isFencedOnReply: true});
		await fixture.fnSubmit();

		// A loaded refresh that has not yet flushed the queued success keeps the confirmation pending.
		fixture.context.settleTransferBalanceConfirmation({isLoaded: true});
		fixture.context.flushDeferredMutationUi();
		expect(fixture.status.textContent).toBe(SUCCESS_MESSAGE);
		expect(fixture.controls["campaign-transfer-gp"].value).toBe("0");

		fixture.context.settleTransferBalanceConfirmation({isLoaded: false});
		expect(fixture.getRetry()).toBeUndefined();
		expect(fixture.status.textContent).toBe(SUCCESS_MESSAGE);
	});
});
