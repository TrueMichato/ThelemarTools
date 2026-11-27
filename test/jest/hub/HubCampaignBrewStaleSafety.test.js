import fs from "node:fs";

import {HubApiClient, HubApiError} from "../../../js/hub/hub-api-client.js";
import * as brewContext from "../../../js/hub/hub-brew-context.js";
import {HubCampaignContentPanel} from "../../../js/hub/hub-campaign-content-panel.js";

const read = path => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const getStaleError = (activeBrewBundleVersionId = "brew-other") => new HubApiError({
	code: "BREW_VERSION_STALE",
	status: 409,
	details: {activeBrewBundleVersionId},
});

function getFakeRoot () {
	const elements = new Map();
	const getElement = id => {
		if (!elements.has(id)) {
			elements.set(id, {
				id,
				textContent: "",
				disabled: false,
				classes: new Set(),
				classList: {toggle (name, isOn) { isOn ? this._owner.classes.add(name) : this._owner.classes.delete(name); }},
				addEventListener () {},
			});
			elements.get(id).classList._owner = elements.get(id);
		}
		return elements.get(id);
	};
	return {
		elements,
		getElement,
		querySelector: selector => getElement(selector.replace(/^#/, "")),
		querySelectorAll: () => [],
		setAttribute () {},
	};
}

function getFakeApi ({fnActivate = async () => ({brewBundle: {id: "brew-new", version: 3}})} = {}) {
	const calls = [];
	return {
		calls,
		pCreateBrewBundleVersion: async args => {
			calls.push(["create", args]);
			return {brewBundle: {id: "brew-new", version: 3}};
		},
		pActivateBrewBundleVersion: async args => {
			calls.push(["activate", args]);
			return fnActivate(args);
		},
	};
}

function getPanel ({api, context}) {
	const root = getFakeRoot();
	const contextChanges = [];
	const panel = new HubCampaignContentPanel({
		root,
		api,
		campaignId: "campaign-1",
		context,
		canManage: true,
		fnGetErrorMessage: error => `message:${error?.code}:${error?.createdBrewBundleVersion ?? "none"}`,
		pOnContextChanged: async () => { contextChanges.push(true); },
		fnConfirm: () => true,
	});
	panel._renderCandidates = () => {};
	return {panel, root, contextChanges};
}

const brewDoc = source => ({head: {filename: `${source}.json`}, body: {_meta: {sources: [{json: source}]}, spell: [{name: `${source} Spark`, source}]}});

describe("Campaign brew client stale-safety", () => {
	it("sends the expected active version on activation, including an explicit null", async () => {
		const calls = [];
		const client = new HubApiClient({
			fnFetch: async (path, opts = {}) => {
				calls.push({path, opts});
				const body = path === "/api/session" ? {signedIn: true, csrfToken: "csrf-1"} : {brewBundle: {id: "brew-2"}};
				return {ok: true, status: 200, headers: {get: () => "application/json"}, json: async () => body, text: async () => JSON.stringify(body)};
			},
		});
		await client.pGetSession();
		await client.pActivateBrewBundleVersion({campaignId: "c 1", versionId: "brew-2", expectedActiveBrewBundleVersionId: "brew-1", idempotencyKey: "a-1"});
		await client.pActivateBrewBundleVersion({campaignId: "c 1", versionId: "brew-2", expectedActiveBrewBundleVersionId: null, idempotencyKey: "a-2"});

		expect(calls[1].path).toBe("/api/campaigns/c%201/brew-versions/brew-2/activate");
		expect(JSON.parse(calls[1].opts.body)).toEqual({expectedActiveBrewBundleVersionId: "brew-1"});
		expect(JSON.parse(calls[2].opts.body)).toEqual({expectedActiveBrewBundleVersionId: null});
	});

	it("activates a version against the active version the DM is looking at", async () => {
		const api = getFakeApi();
		const {panel} = getPanel({api, context: {brewBundle: {id: "brew-1", version: 1}}});
		await panel._pActivate({id: "brew-2", version: 2});
		panel._context = {brewBundle: null};
		await panel._pActivate({id: "brew-2", version: 2});

		expect(api.calls.map(([, args]) => args.expectedActiveBrewBundleVersionId)).toEqual(["brew-1", null]);
		expect(api.calls.every(([type, args]) => type === "activate" && args.versionId === "brew-2")).toBe(true);
	});

	it("uses a new command key for an activation retried against a different active version", async () => {
		let isStale = true;
		const api = getFakeApi({fnActivate: async () => {
			if (isStale) throw new HubApiError({code: "NETWORK_UNAVAILABLE", status: 0});
			return {brewBundle: {id: "brew-2", version: 2}};
		}});
		const {panel} = getPanel({api, context: {brewBundle: {id: "brew-1", version: 1}}});
		await panel._pActivate({id: "brew-2", version: 2});
		await panel._pActivate({id: "brew-2", version: 2});
		panel._context = {brewBundle: {id: "brew-3", version: 3}};
		isStale = false;
		await panel._pActivate({id: "brew-2", version: 2});

		const [first, retry, moved] = api.calls.map(([, args]) => args);
		expect(retry.idempotencyKey).toBe(first.idempotencyKey);
		expect(moved.idempotencyKey).not.toBe(first.idempotencyKey);
		expect(moved.expectedActiveBrewBundleVersionId).toBe("brew-3");
	});

	it("explains a stale activation and refreshes the campaign content", async () => {
		const api = getFakeApi({fnActivate: async () => { throw getStaleError(); }});
		const {panel, root, contextChanges} = getPanel({api, context: {brewBundle: {id: "brew-1", version: 1}}});
		await panel._pActivate({id: "brew-2", version: 2});

		const status = root.getElement("campaign-content-action-status");
		expect(status.textContent).toBe("message:BREW_VERSION_STALE:none");
		expect(status.classes.has("hub-inline-status--error")).toBe(true);
		expect(contextChanges).toHaveLength(1);
	});

	it("publishes the picker selection against the active version it merged from, not a later refresh", async () => {
		const api = getFakeApi();
		api.pCreateBrewBundleVersion = async args => {
			api.calls.push(["create", args]);
			// A realtime refresh lands while the new version is being validated.
			panel._context = {brewBundle: {id: "brew-co-dm", version: 2, content: [brewDoc("COD")]}};
			return {brewBundle: {id: "brew-new", version: 3}};
		};
		const {panel} = getPanel({api, context: {brewBundle: {id: "brew-1", version: 1, content: [brewDoc("KEEP")]}}});
		panel._candidates = [{head: {docIdLocal: "doc-new", filename: "new.json"}, body: brewDoc("NEW").body}];
		panel._selectedIds.add("doc-new");
		await panel._pPublishSelected();

		expect(api.calls.map(([type]) => type)).toEqual(["create", "activate"]);
		expect(api.calls[0][1].brewDocs.map(doc => doc.head.filename)).toEqual(["KEEP.json", "new.json"]);
		expect(api.calls[1][1]).toEqual(expect.objectContaining({versionId: "brew-new", expectedActiveBrewBundleVersionId: "brew-1"}));
	});

	it("publishes from no active homebrew with an explicit null expectation", async () => {
		const api = getFakeApi();
		const {panel} = getPanel({api, context: {brewBundle: null}});
		panel._candidates = [{head: {docIdLocal: "doc-new", filename: "new.json"}, body: brewDoc("NEW").body}];
		panel._selectedIds.add("doc-new");
		await panel._pPublishSelected();

		expect(api.calls[1][1]).toEqual(expect.objectContaining({expectedActiveBrewBundleVersionId: null}));
	});

	it("explains that a stale picker publish saved the version without activating it", async () => {
		const api = getFakeApi({fnActivate: async () => { throw getStaleError(); }});
		const {panel, root, contextChanges} = getPanel({api, context: {brewBundle: {id: "brew-1", version: 1, content: []}}});
		panel._candidates = [{head: {docIdLocal: "doc-new", filename: "new.json"}, body: brewDoc("NEW").body}];
		panel._selectedIds.add("doc-new");
		await panel._pPublishSelected();

		expect(root.getElement("campaign-content-browser-status").textContent).toBe("message:BREW_VERSION_STALE:3");
		expect(contextChanges).toHaveLength(1);
		expect(panel._selectedIds.has("doc-new")).toBe(true);
	});

	it("publishes an upload against the composed-time active version and annotates a stale activation", async () => {
		const api = getFakeApi();
		await expect(brewContext.pPublishCampaignBrewVersion({
			api,
			campaignId: "campaign-1",
			brewDocs: [brewDoc("UP")],
			expectedActiveBrewBundleVersionId: "brew-1",
			idempotencyKey: "upload-1",
		})).resolves.toEqual({brewBundle: {id: "brew-new", version: 3}});
		expect(api.calls).toEqual([
			["create", {campaignId: "campaign-1", brewDocs: [brewDoc("UP")], idempotencyKey: "upload-1"}],
			["activate", {campaignId: "campaign-1", versionId: "brew-new", expectedActiveBrewBundleVersionId: "brew-1", idempotencyKey: "upload-1:activate"}],
		]);

		const staleApi = getFakeApi({fnActivate: async () => { throw getStaleError(); }});
		const error = await brewContext.pPublishCampaignBrewVersion({
			api: staleApi,
			campaignId: "campaign-1",
			brewDocs: [brewDoc("UP")],
			expectedActiveBrewBundleVersionId: null,
			idempotencyKey: "upload-2",
		}).catch(caught => caught);
		expect(error).toEqual(expect.objectContaining({code: "BREW_VERSION_STALE", createdBrewBundleVersion: 3}));

		const failingApi = getFakeApi({fnActivate: async () => { throw new HubApiError({code: "FORBIDDEN", status: 403}); }});
		const forbidden = await brewContext.pPublishCampaignBrewVersion({api: failingApi, campaignId: "c", brewDocs: [], expectedActiveBrewBundleVersionId: null, idempotencyKey: "k"}).catch(caught => caught);
		expect(forbidden.createdBrewBundleVersion).toBeUndefined();
	});

	it("tells the DM someone else changed campaign homebrew and to reload and retry", () => {
		expect(brewContext.getCampaignBrewStaleText(getStaleError())).toBe(
			"Someone else changed campaign homebrew while you were working, so nothing was changed. The latest campaign homebrew has been reloaded; review it and try again.",
		);
		expect(brewContext.getCampaignBrewStaleText(Object.assign(getStaleError(), {createdBrewBundleVersion: 4}))).toBe(
			"Someone else changed campaign homebrew while you were working. Your homebrew was saved as version 4 but not activated. The latest campaign homebrew has been reloaded; review it, then activate version 4 or publish again.",
		);
	});

	it("routes the upload form through the stale-safe publish helper with its composed-time expectation", () => {
		const page = read("js/hub/hub-page.js");
		expect(page).toContain("case \"BREW_VERSION_STALE\": return getCampaignBrewStaleText(error);");
		const upload = page.slice(page.indexOf("getElementById(\"campaign-brew-form\")?.addEventListener"), page.indexOf("getElementById(\"campaign-rules-form\")?.addEventListener"));
		expect(upload).toMatch(/const expectedActiveBrewBundleVersionId = currentContext\?\.brewBundle\?\.id \|\| null;[\s\S]*?pRunFormMutation/);
		expect(upload).toContain("fingerprint: JSON.stringify([getFormFingerprint(event.currentTarget), expectedActiveBrewBundleVersionId])");
		expect(upload).toContain("pPublishCampaignBrewVersion({");
		expect(upload).not.toContain("api.pActivateBrewBundleVersion(");
		expect(upload).toMatch(/BREW_VERSION_STALE[\s\S]*?pGetCampaignContext/);
	});
});
