import {jest} from "@jest/globals";
import {JourneyEngine, createJourneyState, DEFAULT_STORAGE_KEY as key} from "../../js/journeytracker/journeytracker-engine.js";
import {createJourneyStore, pReadJourney, INDEX_KEY, DM_IMPORT_KEY, journeyKey} from "../../js/journeytracker/journeytracker-store.js";
import {createPartyAdapter, MANUAL_KEY, DISPLAY_NAMES_KEY} from "../../js/journeytracker/journeytracker-party.js";

const fixtures = () => {
	const data = {
		[key]: createJourneyState(),
		[journeyKey("other")]: createJourneyState(),
		[INDEX_KEY]: {ids: [{id: "main", name: ""}, {id: "other", name: ""}], current: "main"},
	};
	const backend = {
		pGet: jest.fn(async k => structuredClone(data[k] ?? null)),
		pSet: jest.fn(async (k, value) => { data[k] = structuredClone(value); }),
		pRemove: jest.fn(async k => { delete data[k]; }),
	};
	let lock = Promise.resolve();
	const open = async (id = "main") => {
		let editable = true;
		let owner = true;
		const {state} = await pReadJourney(backend, id);
		const onSaved = jest.fn();
		const store = createJourneyStore({
			backend,
			id,
			state,
			onSaved,
			assertOwner: async () => { if (!owner) throw new Error("lost grant"); },
			withIndexLock: fn => {
				const next = lock.then(fn);
				lock = next.catch(() => {});
				return next;
			},
			trackWrite: promise => promise,
		});
		const engine = new JourneyEngine({
			state,
			key: journeyKey(id),
			storage: store,
			canEdit: () => editable,
			dice: () => { throw new Error("readers cannot roll"); },
		});
		const adapter = createPartyAdapter({store, rosterStore: null});
		await adapter.pStart(engine);
		return {
			store,
			engine,
			adapter,
			onSaved,
			drain: () => { editable = false; },
			release: () => { editable = owner = false; },
		};
	};
	return {backend, data, open};
};

test("a draining grant finishes accepted writes in order; old callbacks cannot edit, undo, roll or confirm", async () => {
	const {data, backend, open} = fixtures();
	const {engine, adapter, drain, release, onSaved} = await open();
	const hold = Promise.withResolvers();
	const started = Promise.withResolvers();
	const write = backend.pSet.getMockImplementation();
	backend.pSet.mockImplementationOnce(async (...args) => { started.resolve(); await hold.promise; await write(...args); });
	engine.startDay();
	await started.promise;
	engine.rollRisk(0, 8);
	engine.advance();
	engine.setArea({baseDc: 15});
	const draft = engine.reopen(0).preview({adjustment: 1});
	const depth = engine.undoDepth();
	drain();
	expect(backend.pSet).toHaveBeenCalledTimes(1);
	hold.resolve();
	expect(await engine.pFlush()).toBe(true);
	expect(data[key]).toMatchObject({phase: "journey", cursor: 1, area: {baseDc: 15}});
	expect(data[key].segments[0].risk.total).toBe(8);
	release();
	const before = structuredClone(engine.s);
	engine.setPace("fast");
	engine.undo();
	engine.rollRisk(1);
	engine.load(createJourneyState());
	expect(engine.batch("Obsolete", () => { throw new Error("should not run"); })).toBeNull();
	expect(await draft.confirm("Too late")).toHaveProperty("error");
	expect(await adapter.setManual([])).toHaveProperty("error");
	expect(await adapter.setDisplayName("m1", "New")).toHaveProperty("error");
	expect(await adapter.decide(adapter.choice(), "manual")).toHaveProperty("error");
	expect(engine.s).toEqual(before);
	expect(engine.undoDepth()).toBe(depth);
	expect(onSaved).toHaveBeenCalledTimes(4);
});

test("a queued save rechecks the actual grant and the complete record; rejected saves never announce", async () => {
	const {data, open} = fixtures();
	const a = await open();
	a.engine.setDawnRoute("Late");
	a.release();
	expect(await a.engine.pFlush()).toBe(false);
	expect(data[key].dawn.route).toBe("");
	expect(a.onSaved).not.toHaveBeenCalled();
	const b = await open();
	data[key].unrecognisedField = "keep me";
	b.engine.setDawnRoute("Private draft");
	expect(await b.engine.pFlush()).toBe(false);
	expect(b.engine.saveError.conflict).toBe(true);
	expect(data[key].unrecognisedField).toBe("keep me");
	expect(data[key].dawn.route).toBe("");
	expect(b.engine.s.dawn.route).toBe("Private draft");
	expect(b.onSaved).not.toHaveBeenCalled();
});

test("a missing readback never counts as a saved correction; the draft and its Undo survive retry", async () => {
	const {backend, data, open} = fixtures();
	const {engine, onSaved} = await open();
	engine.startDay();
	engine.advance();
	await engine.pFlush();
	const preview = engine.reopen(0).preview({adjustment: 1});
	backend.pSet.mockResolvedValueOnce(undefined);
	expect(await preview.confirm("Wind")).toHaveProperty("unsaved", true);
	expect(engine.rmNow()).toBe(1);
	expect(data[key].rmManual).toEqual([]);
	expect(onSaved).toHaveBeenCalledTimes(2);
	expect(await engine.pRetry()).toBe(true);
	expect(data[key].rmManual[0].value).toBe(1);
	engine.undo();
	await engine.pFlush();
	expect(data[key].rmManual).toEqual([]);
});

test("different journeys merge distinct aliases but refuse stale replacements of names and manual heroes", async () => {
	const {data, open} = fixtures();
	const a = await open();
	const b = await open("other");
	await Promise.all([a.adapter.setDisplayName("m1", "Ash"), b.adapter.setDisplayName("m2", "Elm")]);
	expect(data[DISPLAY_NAMES_KEY]).toEqual({"manual:m1": "Ash", "manual:m2": "Elm"});
	expect(await a.adapter.setDisplayName("m2", "Oak")).toHaveProperty("error");
	expect(data[DISPLAY_NAMES_KEY]["manual:m2"]).toBe("Elm");
	await b.adapter.setManual([{id: "m3", name: "Pine"}]);
	expect(await a.adapter.setManual([])).toHaveProperty("error");
	expect(await a.adapter.pFlush()).toBe(false);
	expect(a.adapter.drafts()).toEqual({manualParty: [], displayNames: {"manual:m2": "Oak"}});
	expect(data[MANUAL_KEY][0].name).toBe("Pine");
});

test("index operations retain siblings, reject a stale delete and never recreate a removed record", async () => {
	const {backend, data, open} = fixtures();
	const a = await open();
	const b = await open("other");
	const snapshot = await pReadJourney(backend, "other");
	a.engine.setJourneyName("East");
	b.engine.setJourneyName("West");
	await Promise.all([a.engine.pFlush(), b.engine.pFlush()]);
	expect(data[INDEX_KEY].ids.map(j => j.name)).toEqual(["East", "West"]);
	await expect(a.store.pDelete("other", snapshot)).rejects.toThrow(/changed/);
	await a.store.pDelete("other", await pReadJourney(backend, "other"));
	b.engine.setDawnRoute("Stale");
	expect(await b.engine.pFlush()).toBe(false);
	expect(data[journeyKey("other")]).toBeUndefined();
	expect(data[INDEX_KEY].ids).toEqual([{id: "main", name: "East"}]);
	await expect(pReadJourney(backend, "other")).rejects.toThrow(/deleted/);
});

test("declining touches only the offer record and retains earlier decisions", async () => {
	const {backend, data, open} = fixtures();
	const {store, onSaved} = await open();
	data[DM_IMPORT_KEY] = {imported: {earlier: "other"}, extra: 42};
	await store.pDismissImport();
	await store.pDismissImport();
	expect(backend.pSet.mock.calls).toEqual([[DM_IMPORT_KEY, {offered: true, imported: {earlier: "other"}, extra: 42}]]);
	expect(onSaved).not.toHaveBeenCalled();
});

test("a saved blank, a sibling or a lost grant rules out reusing the initial slot", async () => {
	const {backend, data, open} = fixtures();
	const item = {id: "main", state: createJourneyState({journeyName: "Crossing"})};
	const options = {nextRecord: {offered: true, imported: {panel: "main"}}};
	const saved = await open();
	data[INDEX_KEY].ids.pop();
	await expect(saved.store.pAdd([item], options)).rejects.toThrow(/changed/);
	delete data[key];
	const fresh = await open();
	data[INDEX_KEY].ids.push({id: "other", name: ""});
	await expect(fresh.store.pAdd([item], options)).rejects.toThrow(/changed/);
	data[INDEX_KEY].ids.pop();
	fresh.release();
	await expect(fresh.store.pAdd([item], options)).rejects.toThrow(/lost grant/);
	expect(backend.pSet).not.toHaveBeenCalled();
});

test("two editors reviewing the same panel save only one copy and preserve the selected journey", async () => {
	const {data, open} = fixtures();
	const a = await open();
	const b = await open("other");
	const add = (view, id) => view.store.pAdd([{id, state: createJourneyState({journeyName: "Ford"})}], {
		nextRecord: {offered: true, imported: {panel: id}},
	});
	await Promise.all([add(a, "first"), expect(add(b, "second")).rejects.toThrow(/changed/)]);
	expect(data[INDEX_KEY]).toEqual({current: "main", ids: [{id: "main", name: ""}, {id: "other", name: ""}, {id: "first", name: "Ford"}]});
	expect(data[journeyKey("second")]).toBeUndefined();
	expect(data[DM_IMPORT_KEY].imported.panel).toBe("first");
});

test("a stale manual list blocks even a no-addition import, and a late source change rolls back the batch", async () => {
	const {data, open} = fixtures();
	const {store} = await open();
	const item = {id: "extra", state: createJourneyState({journeyName: "Road"})};
	const options = {nextRecord: {offered: true, imported: {panel: item.id}}};
	data[MANUAL_KEY] = [{id: "m1", name: "Echo"}];
	const before = structuredClone(data);
	await expect(store.pAdd([item], {...options, manual: []})).rejects.toThrow(/changed/);
	const validate = () => { if (data[DM_IMPORT_KEY]) throw new Error("Source changed"); };
	await expect(store.pAdd([item], {...options, manual: data[MANUAL_KEY], nextManual: [...data[MANUAL_KEY], {id: "p1", name: "Ann"}], validate})).rejects.toThrow("Source changed");
	expect(data).toEqual(before);
});

test("a failed migration index write rolls back only the exact imported rows and bookkeeping", async () => {
	const {backend, data, open} = fixtures();
	const {store, onSaved} = await open();
	const before = structuredClone(data);
	const write = backend.pSet.getMockImplementation();
	backend.pSet.mockImplementation(async (k, value) => {
		if (k === INDEX_KEY) throw new Error("No space");
		await write(k, value);
	});
	await expect(store.pAdd([{id: "road", state: createJourneyState({journeyName: "Road"})}, {id: "extra", state: createJourneyState()}],
		{nextRecord: {offered: true, imported: {source: "road"}}, nextManual: []})).rejects.toThrow("No space");
	expect(data).toEqual(before);
	expect(onSaved).not.toHaveBeenCalled();
	data[DM_IMPORT_KEY] = {offered: true, imported: {source: "other"}};
	await expect(store.pAdd([], {nextRecord: {offered: true}})).rejects.toThrow(/changed/);
	expect(data[DM_IMPORT_KEY].imported.source).toBe("other");
});

test("a failed removal after deleting the value restores the target but never an intervening replacement", async () => {
	const {backend, data, open} = fixtures();
	const {store} = await open();
	const snapshot = await pReadJourney(backend, "other");
	backend.pRemove.mockImplementationOnce(async k => { delete data[k]; throw new Error("Metadata failed"); });
	await expect(store.pDelete("other", snapshot)).rejects.toThrow("Metadata failed");
	expect(await pReadJourney(backend, "other")).toEqual(snapshot);
	backend.pRemove.mockImplementationOnce(async k => { data[k] = createJourneyState({journeyName: "Replacement"}); });
	await expect(store.pDelete("other", snapshot)).rejects.toThrow(/could not be verified/);
	expect(data[journeyKey("other")].journeyName).toBe("Replacement");
});
