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

const makeResync = ({lastSequence, revision = 3, events = [], rulesId = "rules-1"}) => ({
	type: "resync_complete",
	cursor: {campaignId: "cmp", lastSequence},
	campaign: {id: "cmp", activeRulesVersionId: rulesId, activeBrewBundleVersionId: null},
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
