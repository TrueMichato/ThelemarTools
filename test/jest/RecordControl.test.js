import {jest} from "@jest/globals";
import {locks} from "node:worker_threads";
import {createRecordControl, getRecordLockName, pWithRecordLocks} from "../../js/shared/record-control.js";

function table () {
	const tabs = new Set();
	const controllers = [];
	function open (opts = {}) {
		const win = Object.assign(new EventTarget(), {
			navigator: {locks},
			setTimeout,
			clearTimeout,
			localStorage: {
				setItem: (key, newValue) => {
					for (const other of tabs) {
						if (other !== win) queueMicrotask(() => other.dispatchEvent(Object.assign(new Event("storage"), {key, newValue})));
					}
				},
				removeItem: () => {},
			},
		});
		tabs.add(win);
		const view = {win, reads: [], changes: []};
		view.control = createRecordControl({
			kind: "sheet",
			id: "rowan",
			win,
			canPersist: async () => true,
			onChange: change => view.changes.push(change),
			pLoad: async ({isEditor}) => { view.reads.push(isEditor); },
			pConfirm: async () => false,
			hasPendingInput: () => false,
			pFlush: async () => true,
			...opts,
		});
		controllers.push(view.control);
		return view;
	}
	return {open, close: () => Promise.all(controllers.map(control => control.stop()))};
}

describe("per-record editing over the storage-event fallback", () => {
	let tabs;
	beforeEach(() => { tabs = table(); });
	afterEach(async () => { await tabs.close(); });

	it("requires consent and a fresh read after a verified drain, leaving other records and tools alone", async () => {
		const approve = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const flushing = Promise.withResolvers();
		const saved = Promise.withResolvers();
		const a = tabs.open({pConfirm: approve, pFlush: () => { flushing.resolve(); return saved.promise; }});
		const b = tabs.open();
		const mira = tabs.open({id: "mira"});
		const journey = tabs.open({kind: "journey"});
		await a.control.start();
		await Promise.all([b.control.start(), mira.control.start(), journey.control.start()]);
		const original = a.control.getEditToken();
		const others = [mira, journey].map(t => t.control.getEditToken());
		expect(others.every(Boolean)).toBe(true);
		expect(b.control.getEditToken()).toBeNull();
		await b.control.takeOver();
		expect(b.control.phase).toBe("viewer");
		expect(a.control.getEditToken()).toBe(original);
		const handoff = b.control.takeOver();
		await flushing.promise;
		expect(a.control.getEditToken()).toBeNull();
		expect(a.control.getOwnerSignal()).toBe(original);
		expect(b.control.getEditToken()).toBeNull();
		saved.resolve(true);
		await handoff;
		expect(original.aborted).toBe(true);
		expect(a.control.phase).toBe("viewer");
		expect(b.reads).toEqual([false, false, true]);
		expect(b.control.getEditToken()).not.toBeNull();
		expect(mira.control.getEditToken()).toBe(others[0]);
		expect(journey.control.getEditToken()).toBe(others[1]);
	});

	it("refuses unfinished input, failed saves and a competing request, and ignores late consent after cancellation", async () => {
		const opened = Promise.withResolvers();
		const delayed = Promise.withResolvers();
		const confirm = jest.fn().mockResolvedValueOnce(true).mockImplementationOnce(({signal}) => { opened.resolve(signal); return delayed.promise; });
		const a = tabs.open({
			hasPendingInput: jest.fn().mockReturnValueOnce(true).mockReturnValue(false),
			pFlush: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true),
			pConfirm: confirm,
		});
		const b = tabs.open();
		const c = tabs.open();
		await a.control.start();
		await b.control.start();
		await c.control.start();
		const original = a.control.getEditToken();
		await b.control.takeOver();
		expect(confirm).not.toHaveBeenCalled();
		await b.control.takeOver();
		expect(a.control.getEditToken()).toBe(original);
		const pending = b.control.takeOver();
		const signal = await opened.promise;
		await c.control.takeOver();
		expect(c.control.phase).toBe("viewer");
		b.control.cancel();
		await pending;
		expect(signal.aborted).toBe(true);
		delayed.resolve(true);
		await Promise.resolve();
		expect(a.control.getEditToken()).toBe(original);
		expect(b.control.phase).toBe("viewer");
		expect(confirm).toHaveBeenCalledTimes(2);
	});

	it("frees partial locks after a conflicting library command and does not run the write", async () => {
		const {control, win} = tabs.open();
		await control.start();
		const write = jest.fn();
		const opts = {kind: "sheet", ids: ["rowan", "mira"], win, canPersist: async () => true};
		await expect(pWithRecordLocks(opts, write)).rejects.toThrow(/another tab/);
		expect(write).not.toHaveBeenCalled();
		await locks.request(getRecordLockName("sheet", "mira"), {ifAvailable: true}, lock => expect(lock).not.toBeNull());
		await control.stop();
		await pWithRecordLocks(opts, write);
		expect(write).toHaveBeenCalledTimes(1);
	});

	it("does not turn a read error or unavailable storage into permission, and retries from the current save", async () => {
		const load = jest.fn().mockRejectedValueOnce(new Error("Read failed")).mockResolvedValue(true);
		const a = tabs.open({pLoad: load});
		expect(await a.control.start()).toBe(false);
		expect(a.control.phase).toBe("error");
		expect(a.control.getOwnerSignal()).toBeNull();
		const b = tabs.open({canPersist: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true)});
		await b.control.start();
		expect(b.control.phase).toBe("unavailable");
		expect(b.reads).toEqual([false]);
		await b.control.start();
		await a.control.start();
		expect(b.reads).toEqual([false, true]);
		expect(a.control.phase).toBe("viewer");
	});

	it("keeps viewers read-only during restore and reloads the new value before allowing a claim", async () => {
		let record = "previous";
		const reads = [];
		const {control} = tabs.open({pLoad: async ({isEditor}) => {
			reads.push([isEditor, record]);
			expect(control.getEditToken()).toBeNull();
			if (isEditor) expect(control.phase).toBe("loading");
		}});
		await locks.request("thelemar.recordEditors", async () => {
			await control.start();
			expect(control.phase).toBe("viewer");
			record = "restored";
		});
		await control.takeOver();
		expect(control.phase).toBe("editor");
		expect(reads).toEqual([[false, "previous"], [true, "restored"]]);
		await locks.request("thelemar.recordEditors", {ifAvailable: true}, lock => expect(lock).toBeNull());
	});

	it("rechecks a closing tab's lock before asking an editor that is no longer there", async () => {
		const ready = Promise.withResolvers();
		const closing = Promise.withResolvers();
		const closed = locks.request(getRecordLockName("sheet", "rowan"), () => {
			ready.resolve();
			return closing.promise;
		});
		await ready.promise;
		const {control, win} = tabs.open();
		await control.start();
		expect(control.phase).toBe("viewer");
		// WebKit can finish closing a page before it drops the old tab's grant.
		win.localStorage.setItem = () => closing.resolve();
		const claim = control.takeOver();
		await closed;
		await claim;
		expect(control.phase).toBe("editor");
		expect(control.getEditToken()).not.toBeNull();
	});

	it("never queues or steals from a silent editor when neither notification route reaches it", async () => {
		const a = tabs.open();
		const b = tabs.open();
		await a.control.start();
		const token = a.control.getEditToken();
		await b.control.start();
		b.win.localStorage.setItem = () => { throw new Error("Storage blocked"); };
		await b.control.takeOver();
		expect(a.control.getEditToken()).toBe(token);
		expect(b.control.phase).toBe("viewer");
		expect(b.changes.at(-1).message).toMatch(/try again/);
		await a.control.stop();
		expect(b.control.getOwnerSignal()).toBeNull();
		await b.control.takeOver();
		expect(b.control.getEditToken()).not.toBeNull();
	});

	it("coalesces overlapping refreshes and falls back to focus without ever refreshing an editor", async () => {
		const started = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const refreshed = Promise.withResolvers();
		const focused = Promise.withResolvers();
		const a = tabs.open();
		const load = jest.fn()
			.mockResolvedValueOnce(true)
			.mockImplementationOnce(() => { started.resolve(); return finish.promise; })
			.mockImplementationOnce(() => { refreshed.resolve(); })
			.mockImplementationOnce(() => { focused.resolve(); });
		const b = tabs.open({pLoad: load});
		await a.control.start();
		await b.control.start();
		a.control.notifySaved();
		await started.promise;
		a.control.notifySaved();
		a.control.notifySaved();
		finish.resolve(true);
		await refreshed.promise;
		a.win.dispatchEvent(new Event("focus"));
		b.win.dispatchEvent(new Event("focus"));
		await focused.promise;
		expect(load).toHaveBeenCalledTimes(4);
		expect(a.reads).toEqual([true]);
		expect(b.control.getOwnerSignal()).toBeNull();
	});

	it("restores a cached tab as a viewer when a different editor has taken its place", async () => {
		const viewer = Promise.withResolvers();
		const a = tabs.open({onChange: ({phase}) => { if (phase === "viewer") viewer.resolve(); }});
		await a.control.start();
		const token = a.control.getEditToken();
		const released = new Promise(resolve => token.addEventListener("abort", resolve));
		a.win.dispatchEvent(new Event("pagehide"));
		expect(a.control.getEditToken()).toBeNull();
		await released;
		const b = tabs.open();
		await b.control.start();
		expect(b.control.getEditToken()).not.toBeNull();
		a.win.dispatchEvent(Object.assign(new Event("pageshow"), {persisted: true}));
		await viewer.promise;
		expect(a.control.phase).toBe("viewer");
		expect(a.control.getOwnerSignal()).toBeNull();
	});
});
