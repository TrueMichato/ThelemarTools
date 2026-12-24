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

describe("StorageUtil async backups", () => {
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
		jest.spyOn(backend, "setItem").mockRejectedValueOnce(new Error("write failed"));
		await expect(storage.pSetFromDump({fresh: true})).rejects.toThrow("write failed");
		expect(await storage.pGetDump()).toStrictEqual({old: true});
		jest.spyOn(backend, "removeItem").mockRejectedValueOnce(new Error("remove failed"));
		await expect(storage.pSetFromDump({})).rejects.toThrow("remove failed");
		expect(await storage.pGetDump()).toStrictEqual({old: true});
	});

	it("propagates metadata failures to the restore caller and allows a retry", async () => {
		const storage = getStorage();
		const backend = await storage._getAsyncStorage();
		const setItem = backend.setItem;
		backend.setItem = async (key, value) => {
			if (key === storage._META_KEY) throw new Error("metadata failed");
			return setItem(key, value);
		};
		await expect(storage.pSetFromDump(TRACKERS)).rejects.toThrow("metadata failed");
		backend.setItem = setItem;
		await storage.pSetFromDump(TRACKERS);
		expect(await storage.pGetDump()).toEqual(TRACKERS);
	});
});
