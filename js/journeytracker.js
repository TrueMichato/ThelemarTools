// One control per open journey. A load owns its engine, live party subscription and accepted save.
import {createRecordControl, pWithRecordLocks} from "./shared/record-control.js";
import {JourneyEngine, STATE_VERSION, createJourneyState} from "./journeytracker/journeytracker-engine.js";
import {createJourneyStore, INDEX_KEY, DM_IMPORT_KEY, journeyKey, pReadIndex, pReadJourney} from "./journeytracker/journeytracker-store.js";
import {setEngine, party, hooks, schedule, toast, themeModel, themeRoot, ui} from "./journeytracker/journeytracker-ui-core.js";
import {initChrome, downloadText, hasUnfinishedInput, pConfirmHandoff} from "./journeytracker/journeytracker-ui-render.js";
import {createPartyAdapter, mapManual, defaultManualParty, MANUAL_KEY} from "./journeytracker/journeytracker-party.js";
import {extractDmScreenJourneys, planImport, reconcileImportedRisk, adoptManualPlayers} from "./journeytracker/journeytracker-migrate.js";
import {pPickImports, setImportReport} from "./journeytracker/journeytracker-ui-import.js";
import {h} from "./journeytracker/journeytracker-ui-dom.js";

const root = themeRoot();
themeModel.apply(root, themeModel.getStored());
root.hidden = false;

const formatDate = day => `Day ${day}`;
const newId = () => `j${crypto.randomUUID()}`;
const backend = globalThis.StorageUtil;
let current = null;
let openingSave = null;
let busy = false;
const pendingWrites = new Set();
let operationError = "";

const trackWrite = async promise => {
	pendingWrites.add(promise);
	try { return await promise; } finally { pendingWrites.delete(promise); }
};
const hasErrors = view => !!(view.engine.saveError || view.adapter.manualStatus().error || view.adapter.displayStatus().error);
const unfinished = () => hasUnfinishedInput() || current?.view?.adapter.isDeciding();
const hasPendingInput = slot => {
	if (slot !== current || busy || hasErrors(slot.view)) return true;
	if (!unfinished()) return false;
	// Don't rebuild the board while a number or IME entry is incomplete.
	document.getElementById("jt-status").textContent = "Editing here · Finish or cancel the open edit before handing over this journey.";
	return true;
};

function show (slot, {refresh = false} = {}) {
	const {adapter, engine} = slot.view;
	Object.assign(party, adapter);
	setEngine(engine, {refresh});
}

async function pLoad (slot, {isEditor, signal}) {
	const {id, control} = slot;
	const {index, state} = await pReadJourney(backend, id);
	if (!state && await backend.pIsAsyncFake()) throw new Error("Browser storage is unavailable. Enable storage, then retry.");
	if (signal.aborted) return false;
	if (!current) openingSave = state;
	const view = {index, signal};
	const isCurrent = () => current === slot && slot.view === view;
	const owns = () => !signal.aborted && signal === control.getOwnerSignal() && (slot.view === view || slot.loading === view);
	const assertOwner = async () => {
		if (!navigator.locks?.request || backend.isSyncFake() || await backend.pIsAsyncFake()) throw new Error("Browser storage or editing control is unavailable. Export your draft.");
		if (!owns()) throw new Error("This tab no longer edits this journey.");
	};
	const store = view.store = createJourneyStore({
		backend,
		id,
		state,
		assertOwner,
		trackWrite,
		withIndexLock: fn => navigator.locks.request(INDEX_KEY, fn),
		onSaved: () => { if (owns()) control.notifySaved(); },
	});
	const onChange = () => { if (isCurrent()) schedule(); };
	view.engine = new JourneyEngine({
		storage: store,
		key: journeyKey(id),
		state,
		formatDate,
		canEdit: () => isCurrent() && !busy && signal === control.getEditToken() && !signal.aborted,
		onStorageError: onChange,
	});
	view.adapter = createPartyAdapter({store, onChange});
	slot.loading = view;
	try {
		await view.adapter.pStart(view.engine);
		if (signal.aborted) return false;
		if (isEditor) view.index = await store.pSelect(index);
		if (signal.aborted) return false;
		const refresh = !isEditor && !!slot.view && control.phase === "viewer";
		slot.view?.adapter.stop();
		slot.view = view;
		if (isCurrent()) show(slot, {refresh});
		return true;
	} finally {
		if (slot.loading === view) slot.loading = null;
		if (slot.view !== view) view.adapter.stop();
	}
}

function createSlot (id) {
	const slot = {id, view: null, message: ""};
	slot.control = createRecordControl({
		kind: "journey",
		id,
		pLoad: data => pLoad(slot, data),
		onChange: ({message}) => {
			slot.message = message;
			if (slot === current) {
				operationError = "";
				schedule();
			}
		},
		hasPendingInput: () => hasPendingInput(slot),
		pConfirm: ({signal}) => pConfirmHandoff(slot.view.engine.s.journeyName, signal),
		pFlush: async () => {
			const view = slot.view;
			if (!view) return true;
			if (!await view.adapter.pFlush() || !await view.engine.pFlush()) return false;
			await Promise.all(pendingWrites);
			return slot !== current || !unfinished();
		},
	});
	return slot;
}

async function pOpen (id) {
	const old = current;
	const slot = createSlot(id);
	try {
		if (!await slot.control.start()) throw new Error(slot.message || "Could not open that journey.");
		if (old && !await old.control.stop()) throw new Error("Finish saving the current journey before switching.");
		old?.view.adapter.stop();
		current = slot;
		openingSave = null;
		show(slot);
		const url = new URL(location.href);
		url.searchParams.set("journey", id);
		history.replaceState(history.state, "", url);
	} finally {
		if (current !== slot) {
			await slot.control.stop();
			slot.view?.adapter.stop();
		}
	}
}

// Prevent a second selection, takeover, or late file/dialog callback from replacing work mid-operation.
async function pRun (fn, {switching = false} = {}) {
	const slot = current;
	const {view, control} = slot;
	if (busy || (!switching && !view.engine.canEdit()) || ["requesting", "releasing", "loading"].includes(control.phase)) return;
	if (unfinished() || hasErrors(view)) throw new Error("Finish or cancel pending edits and resolve save errors before switching or importing.");
	const check = () => {
		if (slot !== current || view !== slot.view || view.signal.aborted || (!switching && control.getEditToken() !== view.signal)) throw new Error("The journey changed. Try again.");
	};
	busy = true;
	operationError = "";
	schedule();
	try {
		if (!await view.adapter.pFlush() || !await view.engine.pFlush()) throw new Error("Finish saving this journey first.");
		check();
		await fn(slot, check);
	} finally {
		busy = false;
		schedule();
	}
}

async function pAdd (slot, items, options) {
	const ids = items.map(item => item.id).filter(id => id !== slot.id);
	const add = () => slot.view.store.pAdd(items, options);
	slot.view.index = ids.length ? await pWithRecordLocks({kind: "journey", ids}, add) : await add();
	if (!items.length) return;
	const id = items[0].id;
	if (id !== slot.id) await pOpen(id);
	else await pLoad(slot, {isEditor: true, signal: slot.view.signal});
}

function exportJson () {
	const {engine, adapter, store} = current.view;
	const state = engine.canEdit() || hasErrors(current.view) ? engine.s : store.accepted() ?? engine.s;
	downloadJourney(state, adapter.drafts());
}

function downloadJourney (state, drafts = {}) {
	const slug = (state.journeyName || "journey").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "journey";
	const data = {journeyTracker: STATE_VERSION, exportedAt: new Date().toISOString(), state};
	if (Object.keys(drafts).length) data.unsavedPreferences = drafts;
	downloadText(JSON.stringify(data, null, "\t"), `${slug}.json`, "application/json");
}

function reportError (err) {
	operationError = err.message || String(err);
	schedule();
}

hooks.journeys = {
	list: () => current.view.index.ids,
	current: () => current.id,
	rename: name => current.view.engine.setJourneyName(name),
	async refreshList () {
		const {view} = current;
		try {
			const index = await pReadIndex(backend);
			if (current.view !== view || ui.pop?.type !== "journeys") return;
			if (JSON.stringify(view.index.ids) === JSON.stringify(index.ids)) return;
			view.index = index;
			schedule();
		} catch (err) { if (current.view === view) reportError(err); }
	},
	pSwitch: id => pRun(() => pOpen(id), {switching: true}),
	pNew: () => pRun(async slot => {
		await pAdd(slot, [{id: newId(), state: createJourneyState()}]);
		toast("New journey — give it a name above.");
	}),
	pDelete: id => pRun(async (slot, check) => {
		if (id === slot.id) return;
		const snapshot = await pReadJourney(backend, id);
		check();
		const name = snapshot.state?.journeyName || "Untitled journey";
		if (!confirm(`Delete “${name}”? This can't be undone.`)) return;
		slot.view.index = await pWithRecordLocks({kind: "journey", ids: [id]}, () => slot.view.store.pDelete(id, snapshot));
	}),
	exportJson,
	pImport: file => pRun(async (slot, check) => {
		const text = await file.text();
		check();
		let obj;
		try { obj = JSON.parse(text); } catch { throw new Error("That file isn't valid JSON."); }
		const state = obj?.state ?? obj;
		if (state?.v !== STATE_VERSION || !Array.isArray(state?.segments)) throw new Error("That file isn't a Journey Tracker journey.");
		await pAdd(slot, [{id: newId(), state}]);
		toast(`Imported “${state.journeyName || "Untitled journey"}”.`);
	}),
	pImportDmScreen: () => pRun(pImportDmScreen),
	reportError,
};

hooks.access = () => {
	const {control, view, message} = current;
	const phase = busy ? "loading" : control.phase;
	return {
		phase,
		message: operationError || message,
		request: () => { operationError = ""; return control.takeOver(); },
		cancel: () => control.cancel(),
		retry: () => { operationError = ""; return control.start(); },
		retrySave: async () => {
			if (view !== current.view || !control.getEditToken()) return;
			if (await view.engine.pRetry()) operationError = "";
			schedule();
		},
	};
};

/* ---------- Bringing journeys over from the DM Screen ---------- */

const isPristine = state => {
	if (!state) return true;
	const norm = st => {
		const {party: _p, ...rest} = new JourneyEngine({state: st, formatDate}).s;
		return JSON.stringify(rest);
	};
	return !state.party?.source && norm(state) === norm(createJourneyState());
};

async function pImportDmScreen (slot, check, auto = false) {
	const record = await backend.pGet(DM_IMPORT_KEY);
	if (auto && record?.offered) return;
	const nextRecord = {...record, offered: true, imported: {...record?.imported}};
	const save = await backend.pGet(globalThis.VeCt?.STORAGE_DMSCREEN || "DMSCREEN_STORAGE");
	const all = extractDmScreenJourneys(save);
	const index = await pReadIndex(backend);
	check();
	const refs = all.filter(r => !index.ids.some(j => j.id === nextRecord.imported[r.sourcePath]));
	const {engine, adapter, store} = slot.view;
	const choice = adapter.choice();
	const players = adapter.status().source === "roster" && !choice.pending ? engine.players : null;
	const plan = planImport(refs, players ? {players} : {});
	const manual = !players && plan.items.length ? await backend.pGet(MANUAL_KEY) : null;
	check();
	const chosen = plan.mode === "picker" ? await pPickImports(plan.items) : null;
	check();
	const items = plan.mode === "picker" ? plan.items.filter(it => chosen?.includes(it.sourcePath)) : plan.items;
	if (items.length && choice !== adapter.choice()) throw new Error("The party changed. Reopen the DM Screen import to review the new party.");
	let nextManual;
	const done = [];
	for (const item of items) {
		const {journey} = item;
		let state = journey.state;
		const notes = [];
		if (players) {
			state.party = {source: "roster", ids: journey.players.map(p => p.id)};
			reconcileImportedRisk(state, journey.riskModifier, players);
			const missing = journey.players.filter(p => !players.some(r => r.id === p.id)).map(p => p.name);
			if (missing.length) notes.push(`Not in the Party Tracker's party: ${missing.join(", ")}. Their assignments are kept but hidden until they're back.`);
		} else {
			const base = nextManual ?? manual ?? defaultManualParty();
			const adopted = adoptManualPlayers(state, journey.players, base, {isDefault: !nextManual && !manual});
			state = adopted.state;
			state.party = {source: "manual", ids: adopted.manual.map(p => p.id)};
			if (JSON.stringify(base) !== JSON.stringify(adopted.manual)) nextManual = adopted.manual;
			reconcileImportedRisk(state, journey.riskModifier, adopted.manual.map(mapManual));
			if (adopted.added.length) notes.push(`Added to the manual party: ${adopted.added.join(", ")}.`);
		}
		const id = !done.length && isPristine(store.accepted()) ? slot.id : newId();
		nextRecord.imported[item.sourcePath] = id;
		done.push({item, id, state, notes});
	}
	check();
	await pAdd(slot, done, {record, nextRecord, manual, nextManual});
	if (!done.length) {
		if (!auto && plan.mode === "none") toast(all.length > refs.length ? "Everything from the DM Screen is already here." : "There are no Journey Tracker journeys in the DM Screen to import.");
		return;
	}
	const names = done.map(d => d.item.name);
	setImportReport({
		names,
		from: done.map(d => `“${d.item.name}” came from ${d.item.label}${d.item.dayCount > 1 ? ` (Day ${d.item.dayCount})` : ""}.`),
		notes: [...new Set(done.flatMap(d => [...d.notes, ...d.item.journey.notes]))],
		unmapped: done.flatMap(d => d.item.journey.unmapped.map(u => (done.length > 1 ? {...u, label: `${d.item.name}: ${u.label}`} : u))),
	});
	toast(done.length === 1 ? `Imported “${names[0]}” from the DM Screen.` : `Imported ${done.length} journeys from the DM Screen.`);
}

async function pBoot () {
	const index = await pReadIndex(backend);
	const requested = new URL(location.href).searchParams.get("journey");
	if (requested && !index.ids.some(row => row.id === requested)) throw new Error("That journey is no longer listed in this browser.");
	await pOpen(requested || index.current);
	globalThis.addEventListener("pagehide", () => current.view.adapter.suspend());
	globalThis.addEventListener("pageshow", ev => { if (ev.persisted) current.view.adapter.resume(); });
	globalThis.addEventListener("beforeunload", ev => {
		if (!pendingWrites.size && !hasErrors(current.view) && !unfinished()) return;
		ev.preventDefault();
		ev.returnValue = true;
	});
	globalThis.styleSwitcher?.addFnOnChangeTheme(schedule);
	initChrome();
	if (current.control.getEditToken()) await pRun((slot, check) => pImportDmScreen(slot, check, true)).catch(reportError);
}

function boot () {
	pBoot().catch(err => {
		root.dataset.jtRole = "error";
		document.getElementById("jt-app").replaceChildren(
			h("p", {id: "jt-status", role: "alert"}, `Could not open the saved journey. ${err.message}`),
			openingSave ? h("button", {class: "btn", "data-fk": "jr-export", onclick: () => downloadJourney(openingSave)}, "Export saved journey") : "",
			h("button", {class: "btn", "data-fk": "retry", onclick: () => location.reload()}, "Retry"),
			new URL(location.href).searchParams.has("journey") ? h("a", {class: "btn", href: "journeytracker.html", "data-fk": "open-current"}, "Open current journey") : "");
	});
}

if (document.readyState === "complete") boot();
else window.addEventListener("load", boot, {once: true});
