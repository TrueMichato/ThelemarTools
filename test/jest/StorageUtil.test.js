import "../../js/parser.js";
import "../../js/utils.js";
import {jest} from "@jest/globals";

const TRACKERS = {
	"PARTY_TRACKER_STORAGE": {v: 1, settings: {}, characters: [{id: "a", n: "Rook", hp: {c: 12, m: 17}}]},
	"journeyTracker.v1": {journeyName: "Crossing", day: 3},
	"journeyTracker.v1.index": {current: "main", ids: [{id: "main", name: "Crossing"}]},
	"journeyTracker.v1.manualParty": [{id: "b", name: "Finch", level: 4}],
};

// IndexedDB returns independent snapshots. Sharing the memory store's object references hides lost updates.
function getStorage (data = new Map()) {
	const storage = new StorageUtilMemory();
	const backend = {
		getItem: async key => structuredClone(data.get(key) ?? null),
		setItem: async (key, value) => {
			data.set(key, structuredClone(value));
			return value;
		},
		removeItem: async key => { data.delete(key); },
	};
	storage._getAsyncStorage = async () => backend;
	return storage;
}

function failWrite (backend, faultKey, error) {
	const setItem = backend.setItem;
	return jest.spyOn(backend, "setItem").mockImplementation(async (key, value) => {
		if (key === faultKey) throw error;
		return setItem(key, value);
	});
}

describe("StorageUtil async backups", () => {
	it("recovers legacy saves and indexed journeys without writing or scanning the store", async () => {
		const expected = {
			...TRACKERS,
			"charsheet-characters": [{name: "Rook"}],
			"DMSCREEN_STORAGE": {panels: [{t: 22}]},
			"encounterWorkspaceState_encounterworkspace.html": {version: 8, instances: []},
			"HOMEBREW_2_STORAGE": [],
			"journeyTracker.v1.index": {current: "j42", ids: [{id: "main"}, {id: "j42", name: "Pass"}]},
			"journeyTracker.v1.j42": {journeyName: "Pass", day: 6},
			"journeyTracker.v1.dmImport": {offered: true},
			"journeyTracker.v1.displayNames": {a: "Rook"},
			"otherTrackedSetting": false,
		};
		const data = new Map(Object.entries({
			...expected,
			"_STORAGE_META_STORAGE": {otherTrackedSetting: 1, PARTY_TRACKER_STORAGE: 1, ignored: 0},
			"ignored": "not tracked",
			"partyRoster.v1": {characters: []},
			"journeyTracker.v1.main": "not the main slot",
			"journeyTracker.v1.unindexed": "not in the switcher",
		}));
		const source = getStorage(data);
		const backend = await source._getAsyncStorage();
		const reads = jest.spyOn(backend, "getItem");
		const writes = jest.spyOn(backend, "setItem");
		const removals = jest.spyOn(backend, "removeItem");
		const onIncompleteJourneys = jest.fn();
		const dump = await source.pGetDump({onIncompleteJourneys});
		expect(dump).toEqual(expected);
		expect(onIncompleteJourneys).not.toHaveBeenCalled();
		expect(reads.mock.calls.map(([key]) => key).sort()).toEqual([source._META_KEY, ...Object.keys(expected)].sort());
		expect(writes).not.toHaveBeenCalled();
		expect(removals).not.toHaveBeenCalled();

		const restored = new Map();
		await getStorage(restored).pSetFromDump(dump);
		expect(await getStorage(restored).pGetDump()).toEqual(expected);
	});

	it("omits missing slots and never uses recovery candidates to prune a destination", async () => {
		const data = new Map([["DMSCREEN_STORAGE", {panels: []}]]);
		const storage = getStorage(data);
		expect(await storage.pGetDump()).toEqual({DMSCREEN_STORAGE: {panels: []}});
		expect(data.has(storage._META_KEY)).toBe(false);
		await storage.pSetFromDump({"journeyTracker.v1": {day: 2}});
		expect(await storage.pGet("DMSCREEN_STORAGE")).toEqual({panels: []});
		expect(data.get(storage._META_KEY)).toEqual({"journeyTracker.v1": 1});
	});

	it.each([
		{current: "j1", ids: [{id: "j1", name: "Missing"}]},
		{current: "unindexed", ids: [{id: "main"}]},
		{current: "unindexed", ids: [{id: ["unindexed"]}, null]},
		{current: "unindexed", ids: "unindexed"},
	])("warns without guessing or fabricating saves for index %j", async index => {
		const storage = getStorage(new Map([
			["journeyTracker.v1.index", index],
			["journeyTracker.v1.unindexed", "not a listed journey"],
		]));
		const onIncompleteJourneys = jest.fn();
		expect(await storage.pGetDump({onIncompleteJourneys})).toEqual({"journeyTracker.v1.index": index});
		expect(onIncompleteJourneys).toHaveBeenCalledTimes(1);
	});

	it("warns when a saved journey has no index, but not for an untouched switcher entry", async () => {
		const onIncompleteJourneys = jest.fn();
		const storage = getStorage(new Map([["journeyTracker.v1", {day: 2}]]));
		expect(await storage.pGetDump({onIncompleteJourneys})).toEqual({"journeyTracker.v1": {day: 2}});
		expect(onIncompleteJourneys).toHaveBeenCalledTimes(1);

		const index = {current: "j2", ids: [{id: "main"}, {id: "j2", name: ""}]};
		await storage.pSet("journeyTracker.v1.index", index);
		onIncompleteJourneys.mockClear();
		expect(await storage.pGetDump({onIncompleteJourneys})).toEqual({"journeyTracker.v1": {day: 2}, "journeyTracker.v1.index": index});
		expect(onIncompleteJourneys).not.toHaveBeenCalled();
	});

	it("rejects a failed legacy read instead of returning a partial backup, and permits retry", async () => {
		const storage = getStorage(new Map(Object.entries(TRACKERS)));
		const backend = await storage._getAsyncStorage();
		const getItem = backend.getItem;
		const fault = jest.spyOn(backend, "getItem").mockImplementation(async key => {
			if (key === "journeyTracker.v1") throw new Error("read failed");
			return getItem(key);
		});
		await expect(storage.pGetDump()).rejects.toThrow("read failed");
		fault.mockRestore();
		expect(await storage.pGetDump()).toEqual(TRACKERS);
	});

	it("re-exports every restored key, just like serial writes, even from a new instance", async () => {
		const source = getStorage();
		for (const [key, value] of Object.entries(TRACKERS)) await source.pSet(key, value);
		const dump = await source.pGetDump();
		expect(dump).toEqual(TRACKERS);

		const data = new Map([["untracked", "leave alone"]]);
		await getStorage(data).pSetFromDump(dump);
		const restored = getStorage(data);
		for (const [key, value] of Object.entries(TRACKERS)) expect(await restored.pGet(key)).toEqual(value);
		expect(await restored.pGetDump()).toEqual(dump);
		expect(await restored.pGet("untracked")).toBe("leave alone");
	});

	it("removes every stale key and preserves overlapping keys across repeated restores", async () => {
		const storage = getStorage();
		for (const [key, value] of Object.entries(TRACKERS)) await storage.pSet(key, value);
		const next = {"journeyTracker.v1": {day: 4}, "extra": false};
		await storage.pSetFromDump(next);
		expect(await storage.pGetDump()).toEqual(next);
		expect(await storage.pGet("PARTY_TRACKER_STORAGE")).toBeNull();
		await storage.pSetFromDump(next);
		expect(await storage.pGetDump()).toEqual(next);
		await storage.pSetFromDump({});
		expect(await storage.pGetDump()).toStrictEqual({});
		expect(await storage.pGet("extra")).toBeNull();
	});

	it("tracks concurrent tracker and index writes alongside a removal", async () => {
		const storage = getStorage();
		await storage.pSet("old", true);
		await Promise.all([
			...Object.entries(TRACKERS).map(([key, value]) => storage.pSet(key, value)),
			storage.pRemove("old"),
		]);
		expect(await storage.pGetDump()).toEqual(TRACKERS);
	});

	it("waits for slow metadata writes before resolving individual sets and removals", async () => {
		const data = new Map();
		const storage = getStorage(data);
		const backend = await storage._getAsyncStorage();
		const setItem = backend.setItem;
		backend.setItem = async (key, value) => {
			if (key === storage._META_KEY) await new Promise(resolve => setImmediate(resolve));
			return setItem(key, value);
		};
		await storage.pSet("entry", "saved");
		expect(await getStorage(data).pGetDump()).toStrictEqual({entry: "saved"});
		await storage.pRemove("entry");
		expect(await getStorage(data).pGetDump()).toStrictEqual({});
	});

	it("orders a restore, a subsequent write and an immediate dump on the same instance", async () => {
		const storage = new StorageUtilMemory();
		await storage.pSet("old", true);
		const [, result, dump] = await Promise.all([
			storage.pSetFromDump(TRACKERS),
			storage.pSet("old", 2),
			storage.pGetDump(),
		]);
		expect(result).toBe(2);
		expect(dump).toStrictEqual({...TRACKERS, old: 2});
	});

	it("rejects a failed write before pruning, and a failed removal keeps the key tracked", async () => {
		const storage = getStorage();
		const backend = await storage._getAsyncStorage();
		await storage.pSet("old", true);
		failWrite(backend, "fresh", new Error("write failed"));
		await expect(storage.pSetFromDump({fresh: true})).rejects.toThrow("write failed");
		expect(await storage.pGetDump()).toStrictEqual({old: true});
		jest.spyOn(backend, "removeItem").mockRejectedValueOnce(new Error("remove failed"));
		await expect(storage.pSetFromDump({})).rejects.toThrow("remove failed");
		expect(await storage.pGetDump()).toStrictEqual({old: true});
	});

	it.each(["metadata", "data"])("keeps a first Party save retryable after a %s failure", async failure => {
		const data = new Map();
		const storage = getStorage(data);
		const backend = await storage._getAsyncStorage();
		const partyKey = "PARTY_TRACKER_STORAGE";
		const faultKey = failure === "metadata" ? storage._META_KEY : partyKey;
		const error = new Error(`${failure} failed`);
		const fault = failWrite(backend, faultKey, error);
		await expect(storage.pSet(partyKey, TRACKERS[partyKey])).rejects.toBe(error);
		expect(await storage.pGet(partyKey)).toBeNull();
		expect(await storage.pGetDump()).toStrictEqual({});

		fault.mockRestore();
		await storage.pSet(partyKey, TRACKERS[partyKey]);
		expect(await getStorage(data).pGetDump()).toEqual({[partyKey]: TRACKERS[partyKey]});
	});

	it("does not overwrite an untracked value when indexing it fails", async () => {
		const storage = getStorage(new Map([["existing", "original"]]));
		const backend = await storage._getAsyncStorage();
		failWrite(backend, storage._META_KEY, new Error("metadata failed"));
		await expect(storage.pSet("existing", "replacement")).rejects.toThrow("metadata failed");
		expect(await storage.pGet("existing")).toBe("original");
		expect(await storage.pGetDump()).toStrictEqual({});
	});

	it.each(["same", "other"])("preserves a concurrent writer's %s key when cleaning up a failed data write", async peerKey => {
		const data = new Map();
		const storage = getStorage(data);
		const peer = getStorage(data);
		const backend = await storage._getAsyncStorage();
		const setItem = backend.setItem;
		backend.setItem = async (key, value) => {
			if (key !== "same") return setItem(key, value);
			await peer.pSet(peerKey, "peer");
			throw new Error("data failed");
		};
		await expect(storage.pSet("same", "draft")).rejects.toThrow("data failed");
		expect(await peer.pGetDump()).toStrictEqual({[peerKey]: "peer"});
	});

	it("reports both failures if provisional key cleanup also fails", async () => {
		const storage = getStorage();
		const backend = await storage._getAsyncStorage();
		const dataError = new Error("data failed");
		const cleanupError = new Error("cleanup failed");
		const setItem = backend.setItem;
		backend.setItem = async (key, value) => {
			if (key === "draft") throw dataError;
			if (key === storage._META_KEY && !value.draft) throw cleanupError;
			return setItem(key, value);
		};
		await expect(storage.pSet("draft", true)).rejects.toMatchObject({errors: [dataError, cleanupError]});
		expect(await storage.pGet("draft")).toBeNull();
	});

	it("propagates metadata failures to the restore caller and allows a retry", async () => {
		const storage = getStorage();
		const backend = await storage._getAsyncStorage();
		const fault = failWrite(backend, storage._META_KEY, new Error("metadata failed"));
		await expect(storage.pSetFromDump(TRACKERS)).rejects.toThrow("metadata failed");
		fault.mockRestore();
		await storage.pSetFromDump(TRACKERS);
		expect(await storage.pGetDump()).toEqual(TRACKERS);
	});
});
