import {EventEmitter} from "node:events";
import {HubRealtimeClient} from "../../../js/hub/hub-realtime-client.js";

/*
 * Release M play-test: the 10s gap-safety resync re-emitted `state: live` and `cursor` on every
 * tick even when nothing changed, and every consumer treated each one as a reason to refetch and
 * re-render. A no-change tick must stay silent; a real change or a reconnect must still surface.
 */

class BrowserSocket extends EventEmitter {
	readyState = 1;
	sent = [];
	send (message) { this.sent.push(JSON.parse(message)); }
	close () {
		this.readyState = 3;
		this.emit("close", {code: 1000});
	}

	addEventListener (type, listener) { this.on(type, listener); }
	removeEventListener (type, listener) { this.off(type, listener); }
}

const makeClient = () => {
	const sockets = [];
	const intervals = [];
	const timeouts = [];
	const client = new HubRealtimeClient({
		campaignId: "cmp",
		location: {protocol: "https:", host: "tools.example"},
		fnCreateSocket: () => {
			const socket = new BrowserSocket();
			sockets.push(socket);
			queueMicrotask(() => socket.emit("open"));
			return socket;
		},
		fnSetInterval: fn => {
			intervals.push(fn);
			return intervals.length;
		},
		fnClearInterval: () => {},
		fnSetTimeout: fn => {
			timeouts.push(fn);
			return timeouts.length;
		},
	});
	const seen = {cursor: [], state: [], event: [], resynced: []};
	for (const type of Object.keys(seen)) client.on(type, value => seen[type].push(value));
	return {client, sockets, intervals, timeouts, seen};
};

const makeResync = ({lastSequence, revision = 3, events = [], rulesId = "rules-1", brewId = null}) => ({
	type: "resync_complete",
	cursor: {campaignId: "cmp", lastSequence},
	campaign: {id: "cmp", activeRulesVersionId: rulesId, activeBrewBundleVersionId: brewId},
	membership: {role: "player", accountId: "acct-1"},
	characterRefs: [
		{id: "char-b", revision: 1, projectionRevision: 1},
		{id: "char-a", revision, projectionRevision: 2, operationWatermark: 5},
	],
	events,
	replay: {scannedThroughSequence: lastSequence, hasMore: false},
});

const tick = ({intervals, client, message}) => {
	intervals[0]();
	client._handleMessage(message);
};

describe("hub realtime client refresh churn", () => {
	it("keeps no-change periodic resync ticks silent after the baseline", async () => {
		const {client, intervals, sockets, seen} = makeClient();
		await client.pConnect();
		client._handleMessage(makeResync({lastSequence: 10}));
		expect(seen.cursor).toHaveLength(1);
		expect(seen.state.map(state => state.state)).toEqual(["connecting", "syncing", "live"]);

		for (let i = 0; i < 10; ++i) {
			// Character ref order is not part of the authority contract (memory Map order vs SQL order).
			const message = makeResync({lastSequence: 10});
			if (i % 2) message.characterRefs.reverse();
			tick({intervals, client, message});
		}

		expect(sockets[0].sent).toHaveLength(11);
		expect(seen.cursor).toHaveLength(1);
		expect(seen.state.map(state => state.state)).toEqual(["connecting", "syncing", "live"]);
		expect(seen.resynced).toHaveLength(11);
		expect(seen.resynced.slice(1).every(it => it.isBaseline === false && it.isCursorChanged === false)).toBe(true);
		client.close();
	});

	it("still surfaces a real change and its replayed event exactly once", async () => {
		const {client, intervals, seen} = makeClient();
		await client.pConnect();
		client._handleMessage(makeResync({lastSequence: 10}));
		const invalidation = {id: "ev-11", sequence: 11, type: "character.projection.invalidated", aggregateType: "campaign"};
		tick({intervals, client, message: makeResync({lastSequence: 11, revision: 4, events: [invalidation]})});
		tick({intervals, client, message: makeResync({lastSequence: 11, revision: 4})});

		expect(seen.cursor).toHaveLength(2);
		expect(seen.cursor[1].characterRefs.find(ref => ref.id === "char-a").revision).toBe(4);
		expect(seen.event).toEqual([invalidation]);
		expect(seen.resynced.map(it => it.isCursorChanged)).toEqual([true, true, false]);
		expect(seen.state.filter(state => state.state === "live")).toHaveLength(1);
		client.close();
	});

	it("surfaces a campaign homebrew removal on a periodic tick when no character changed", async () => {
		const {client, intervals, seen} = makeClient();
		await client.pConnect();
		client._handleMessage(makeResync({lastSequence: 10, brewId: "brew-1"}));
		const removal = {id: "ev-11", sequence: 11, type: "brew.deactivated", aggregateType: "campaign", aggregateId: "brew-1"};
		tick({intervals, client, message: makeResync({lastSequence: 11, events: [removal]})});
		tick({intervals, client, message: makeResync({lastSequence: 11})});

		expect(seen.cursor).toHaveLength(2);
		expect(seen.cursor[1].campaign.activeBrewBundleVersionId).toBeNull();
		expect(seen.event).toEqual([removal]);
		expect(seen.resynced.map(it => it.isCursorChanged)).toEqual([true, true, false]);
		client.close();
	});

	it("re-emits the baseline cursor and live state after a real reconnect", async () => {
		const {client, sockets, timeouts, seen} = makeClient();
		await client.pConnect();
		client._handleMessage(makeResync({lastSequence: 10}));
		sockets[0].close();
		timeouts.shift()();
		await new Promise(resolve => setImmediate(resolve));
		expect(sockets[1].sent).toEqual([{type: "resync", afterSequence: 10}]);
		const missed = {id: "ev-12", sequence: 12, type: "transfer.committed"};
		client._handleMessage(makeResync({lastSequence: 12, events: [missed]}));
		// Even an unchanged campaign fingerprint is a new baseline for consumers after a reconnect.
		client._handleMessage(makeResync({lastSequence: 12}));

		expect(seen.cursor).toHaveLength(2);
		expect(seen.event).toEqual([missed]);
		expect(seen.state.filter(state => state.state === "live")).toHaveLength(2);
		expect(seen.resynced.filter(it => it.isBaseline)).toHaveLength(2);
		client.close();
	});
});

describe("campaign page live refresh retry", () => {
	const makeRetry = async ({isRetryAllowed = () => true} = {}) => {
		const {bindHubLiveRefreshRetry} = await import("../../../js/hub/hub-realtime-client.js");
		const listeners = new Set();
		const realtime = {
			on: (type, listener) => {
				if (type !== "resynced") return () => {};
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			emit: (type, value) => type === "resynced" && [...listeners].forEach(listener => listener(value)),
		};
		const queued = [];
		const retry = bindHubLiveRefreshRetry({
			realtime,
			fnQueueRefresh: () => queued.push(true),
			fnIsRetryAllowed: isRetryAllowed,
		});
		return {retry, realtime, queued};
	};

	it("does nothing on resync ticks while no refresh has failed", async () => {
		const {realtime, queued} = await makeRetry();
		for (let i = 0; i < 3; i++) realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(0);
	});

	it("retries a failed refresh on each resync tick until a refresh succeeds", async () => {
		const {retry, realtime, queued} = await makeRetry();
		retry.markFailed();
		realtime.emit("resynced", {isCursorChanged: false});
		realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(2);
		retry.markSucceeded();
		realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(2);
	});

	it("does not stack a retry onto a refresh that is already queued or in flight", async () => {
		let isBusy = true;
		const {retry, realtime, queued} = await makeRetry({isRetryAllowed: () => !isBusy});
		retry.markFailed();
		realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(0);
		isBusy = false;
		realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(1);
	});

	it("stops retrying once unbound", async () => {
		const {retry, realtime, queued} = await makeRetry();
		retry.markFailed();
		retry.unbind();
		realtime.emit("resynced", {isCursorChanged: false});
		expect(queued).toHaveLength(0);
	});

	it("is wired into the campaign page's live refresh success and failure paths", async () => {
		const {readFileSync} = await import("node:fs");
		const source = readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");
		const refresh = source.slice(source.indexOf("const pRefreshLiveViews = async"), source.indexOf("const queueLiveRefresh = "));
		expect(source).toContain("bindHubLiveRefreshRetry({");
		expect(refresh).toMatch(/isProjectionRefreshSuccessful = true;[\s\S]*liveRefreshRetry\.markSucceeded\(\)/);
		expect(refresh).toMatch(/renderError\(error\);[\s\S]*liveRefreshRetry\.markFailed\(\)|liveRefreshRetry\.markFailed\(\);\s*renderError\(error\);/);
	});
});

describe("campaign page campaign-context refresh request", () => {
	/*
	 * Play-test residual: the campaign page consumed its "refetch campaign context" request at the start of a
	 * live refresh. When that refresh returned early (stale projection/snapshot) or failed, the request was
	 * gone, so every later refresh skipped the context refetch until another rules/brew event arrived.
	 * This harness mirrors the page's refresh run: claim before the run, settle on every exit path.
	 */
	const makeRefresh = async ({outcomes}) => {
		const {createHubCampaignContextRefreshRequest} = await import("../../../js/hub/hub-realtime-client.js");
		const contextRefresh = createHubCampaignContextRefreshRequest();
		const runs = [];
		const pRefresh = async () => {
			const claim = contextRefresh.claim();
			let isSucceeded = false;
			try {
				runs.push({isRefreshCampaignContext: claim.isRequested});
				const outcome = outcomes.shift() || "success";
				await Promise.resolve();
				if (outcome === "early-return") return;
				if (outcome === "failure") throw new Error("refresh failed");
				isSucceeded = true;
			} finally {
				claim.settle({isApplied: isSucceeded});
			}
		};
		return {contextRefresh, runs, pRefresh};
	};

	it("keeps a context refresh requested after the run that claimed it returns early", async () => {
		const {contextRefresh, runs, pRefresh} = await makeRefresh({outcomes: ["early-return", "success", "success"]});
		contextRefresh.request();
		await pRefresh();
		expect(contextRefresh.isPending()).toBe(true);
		await pRefresh();
		await pRefresh();
		expect(runs.map(run => run.isRefreshCampaignContext)).toEqual([true, true, false]);
		expect(contextRefresh.isPending()).toBe(false);
	});

	it("keeps a context refresh requested after the run that claimed it fails", async () => {
		const {contextRefresh, runs, pRefresh} = await makeRefresh({outcomes: ["failure", "success"]});
		contextRefresh.request();
		await expect(pRefresh()).rejects.toThrow("refresh failed");
		expect(contextRefresh.isPending()).toBe(true);
		await pRefresh();
		expect(runs.map(run => run.isRefreshCampaignContext)).toEqual([true, true]);
		expect(contextRefresh.isPending()).toBe(false);
	});

	it("coalesces repeated requests into one context refetch and keeps a request made mid-run", async () => {
		const {contextRefresh, runs, pRefresh} = await makeRefresh({outcomes: ["success", "success", "success"]});
		contextRefresh.request();
		contextRefresh.request();
		const pFirst = pRefresh();
		contextRefresh.request();
		await pFirst;
		expect(contextRefresh.isPending()).toBe(true);
		await pRefresh();
		await pRefresh();
		expect(runs.map(run => run.isRefreshCampaignContext)).toEqual([true, true, false]);
	});

	it("does not invent a context refresh for a failed run that never claimed one", async () => {
		const {contextRefresh, runs, pRefresh} = await makeRefresh({outcomes: ["failure", "success"]});
		await expect(pRefresh()).rejects.toThrow("refresh failed");
		expect(contextRefresh.isPending()).toBe(false);
		await pRefresh();
		expect(runs.map(run => run.isRefreshCampaignContext)).toEqual([false, false]);
	});

	it("is settled on every exit path of the campaign page's live refresh", async () => {
		const {readFileSync} = await import("node:fs");
		const source = readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");
		const refresh = source.slice(source.indexOf("const pRefreshLiveViews = async"), source.indexOf("const queueLiveRefresh = "));
		const queue = source.slice(source.indexOf("const queueLiveRefresh = "), source.indexOf("const reloadForAuthorityChange = "));
		expect(source).toContain("createHubCampaignContextRefreshRequest()");
		expect(refresh).toMatch(/const campaignContextRefreshClaim = campaignContextRefresh\.claim\(\);\s*isRefreshing = true;\s*try \{/);
		expect(refresh).toMatch(/\} finally \{\s*isRefreshing = false;\s*campaignContextRefreshClaim\.settle\(\{isApplied: isProjectionRefreshSuccessful\}\);/);
		expect(refresh).not.toMatch(/isCampaignContextRefreshQueued = false/);
		expect(queue).toContain("if (isCampaignContextRefresh) campaignContextRefresh.request();");
	});
});
