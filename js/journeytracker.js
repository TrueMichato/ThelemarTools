// Journey Tracker page entry point (journeytracker.html).
//
// Wires the pure engine (journeytracker-engine.js) to the views (journeytracker-ui-*.js):
//   - the colour theme goes on #jt-root before the page is shown, so it never paints in the default first;
//   - every journey is one engine saved through StorageUtil (IndexedDB via localforage, as the Encounter Workspace and
//     the DM Screen do) — journeys can be large, and localStorage is shared with the rest of the site's 5 MB budget;
//   - the party comes from the Party Tracker's roster, or the manual party when there is none (journeytracker-party.js);
//   - journeys from the DM Screen's old Journey Tracker panel are offered once, and on demand from the journey switcher
//     (journeytracker-migrate.js converts them; the DM Screen save is only ever read).
import {JourneyEngine, DEFAULT_STORAGE_KEY, STATE_VERSION, createJourneyState} from "./journeytracker/journeytracker-engine.js";
import {setEngine, party, hooks, schedule, toast, themeModel, themeRoot, e as liveEngine} from "./journeytracker/journeytracker-ui-core.js";
import {initChrome, downloadText} from "./journeytracker/journeytracker-ui-render.js";
import {createPartyAdapter, mapManual, defaultManualParty} from "./journeytracker/journeytracker-party.js";
import {extractDmScreenJourneys, planImport, reconcileImportedRisk, adoptManualPlayers} from "./journeytracker/journeytracker-migrate.js";
import {pPickImports, setImportReport} from "./journeytracker/journeytracker-ui-import.js";

const root = themeRoot();
themeModel.apply(root, themeModel.getStored());
root.hidden = false;

/* ---------- Journeys: an index plus one saved state per journey ---------- */

export const INDEX_KEY = `${DEFAULT_STORAGE_KEY}.index`;
export const MAIN_ID = "main";
/** The first journey keeps the plain key, so a single-journey user never sees an id in their storage. */
export const journeyKey = (id) => (id === MAIN_ID ? DEFAULT_STORAGE_KEY : `${DEFAULT_STORAGE_KEY}.${id}`);
export const formatDate = (day) => `Day ${day}`;

export const normaliseIndex = (raw) => {
	const ids = Array.isArray(raw?.ids) ? raw.ids.filter(j => j && typeof j.id === "string").map(j => ({id: j.id, name: typeof j.name === "string" ? j.name : ""})) : [];
	if (!ids.length) ids.push({id: MAIN_ID, name: ""});
	const current = ids.some(j => j.id === raw?.current) ? raw.current : ids[0].id;
	return {ids, current};
};

const getErrorMessage = (err) => err?.message || String(err);

/* ---------- Bringing journeys over from the DM Screen ---------- */

/** `{offered, imported: {[sourcePath]: journeyId}}`: whether the one-time offer was made, and what came from where. */
export const DM_IMPORT_KEY = `${DEFAULT_STORAGE_KEY}.dmImport`;
export const DMSCREEN_STORAGE_KEY = "DMSCREEN_STORAGE";

export const normaliseImportRecord = (raw) => ({
	offered: raw?.offered === true,
	imported: raw?.imported && typeof raw.imported === "object" && !Array.isArray(raw.imported)
		? Object.fromEntries(Object.entries(raw.imported).filter(([, id]) => typeof id === "string"))
		: {},
});

/** Journeys in the save that are not already here: a source whose imported journey still exists is skipped. */
export const freshRefs = (refs, record, ids) => refs.filter(r => !ids.some(j => j.id === record.imported[r.sourcePath]));

/** A journey nobody has touched yet (no name, day 1 dawn, default area and party-free state) can take an import's place. */
export const isPristine = (state, formatDateFn = formatDate) => {
	const norm = (st) => {
		const {party: _p, ...rest} = new JourneyEngine({state: st, formatDate: formatDateFn}).s;
		return JSON.stringify(rest);
	};
	return norm(state) === norm(createJourneyState());
};

const sameManual = (a, b) => JSON.stringify(a.map(r => ({id: r.id, name: r.name, level: r.level, journeyActions: r.journeyActions, skillBonuses: r.skillBonuses || {}}))) ===
	JSON.stringify(b.map(r => ({id: r.id, name: r.name, level: r.level, journeyActions: r.journeyActions, skillBonuses: r.skillBonuses || {}})));

async function pBoot () {
	const backend = globalThis.StorageUtil;
	let pendingWrites = 0;
	const warnBeforeLeaving = evt => {
		evt.preventDefault();
		evt.returnValue = true;
	};
	// Displayed changes can precede IndexedDB. Only request a leave warning while a write is in flight.
	const trackWrite = async promise => {
		pendingWrites++;
		if (pendingWrites === 1) globalThis.addEventListener("beforeunload", warnBeforeLeaving);
		try {
			return await promise;
		} finally {
			pendingWrites--;
			if (!pendingWrites) globalThis.removeEventListener("beforeunload", warnBeforeLeaving);
		}
	};
	const store = {
		pGet: k => backend.pGet(k),
		pSet: (k, v) => trackWrite(backend.pSet(k, v)),
		pRemove: k => trackWrite(backend.pRemove(k)),
	};
	const storage = {get: store.pGet, set: store.pSet};
	let storageWarned = false;
	const onStorageError = (err) => {
		if (storageWarned) return;
		storageWarned = true;
		toast(`This journey could not be saved (${getErrorMessage(err)}). Export it to keep a copy.`);
	};

	let index;
	try {
		index = normaliseIndex(await store.pGet(INDEX_KEY));
	} catch {
		index = normaliseIndex(null);
	}
	const pSaveIndex = () => store.pSet(INDEX_KEY, index).catch(onStorageError);

	const adapter = createPartyAdapter({
		store,
		onChange: schedule,
		onDisplayNamesLoadError: (err) => toast(`Could not load Journey Tracker display names (${getErrorMessage(err)}).`),
	});
	Object.assign(party, {
		nameFor: adapter.nameFor,
		shortFor: adapter.shortFor,
		displayNameFor: adapter.displayNameFor,
		setDisplayName: adapter.setDisplayName,
		displayStatus: adapter.displayStatus,
		retryDisplayNames: adapter.retryDisplayNames,
		status: adapter.status,
		choice: adapter.choice,
		decide: adapter.decide,
		manualList: adapter.manualList,
		manualStatus: adapter.manualStatus,
		retryManual: adapter.retryManual,
		setManual: adapter.setManual,
		newManualId: adapter.newManualId,
	});

	let unsubName = null;
	let started = false;
	/* Close the roster channel when the page goes away; a page restored from the back/forward cache
	   re-reads the roster (it may have changed meanwhile) and listens again. */
	globalThis.addEventListener?.("pagehide", () => adapter.stop());
	globalThis.addEventListener?.("pageshow", (ev) => { if (ev.persisted && started) adapter.pStart(liveEngine); });
	const pOpen = async (id) => {
		const eng = await JourneyEngine.pCreate({storage, key: journeyKey(id), formatDate, onStorageError});
		index.current = id;
		const entry = index.ids.find(j => j.id === id);
		/* The index carries each journey's name so the switcher never has to open every journey. */
		unsubName?.();
		unsubName = eng.subscribe((s) => {
			if (entry && entry.name !== (s.journeyName || "")) { entry.name = s.journeyName || ""; pSaveIndex(); }
		});
		if (entry && entry.name !== (eng.s.journeyName || "")) entry.name = eng.s.journeyName || "";
		await pSaveIndex();
		setEngine(eng);
		if (started) adapter.setEngine(eng);
		else { started = true; await adapter.pStart(eng); }
	};

	hooks.journeys = {
		list: () => index.ids.map(j => ({...j})),
		current: () => index.current,
		rename: (name) => liveEngine.setJourneyName(`${name}`.trim()),
		pSwitch: (id) => pOpen(id),
		async pNew () {
			const id = `j${Date.now().toString(36)}`;
			index.ids.push({id, name: ""});
			await pOpen(id);
			toast("New journey — give it a name above.");
		},
		async pDelete (id) {
			if (id === index.current) return;
			index.ids = index.ids.filter(j => j.id !== id);
			await Promise.all([store.pRemove(journeyKey(id)), pSaveIndex()]);
		},
		exportJson () {
			const s = liveEngine.s;
			const slug = (s.journeyName || "journey").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "journey";
			downloadText(JSON.stringify({journeyTracker: STATE_VERSION, exportedAt: new Date().toISOString(), state: s}, null, "\t"), `${slug}.json`, "application/json");
		},
		async pImport (file) {
			let obj;
			try { obj = JSON.parse(await file.text()); } catch { throw new Error("That file isn't valid JSON."); }
			const state = obj?.state ?? obj;
			if (state?.v !== STATE_VERSION || !Array.isArray(state?.segments)) throw new Error("That file isn't a Journey Tracker journey.");
			const id = `j${Date.now().toString(36)}`;
			index.ids.push({id, name: state.journeyName || ""});
			await store.pSet(journeyKey(id), state);
			await pOpen(id);
			toast(`Imported “${state.journeyName || "Untitled journey"}”.`);
		},
	};

	/* ---- DM Screen import ---- */
	let importBusy = false;
	const pReadImportRecord = async () => {
		try { return normaliseImportRecord(await store.pGet(DM_IMPORT_KEY)); } catch { return normaliseImportRecord(null); }
	};

	/**
	 * Fit one converted journey to this page's party, then save it as a journey of its own (or in place of the
	 * untouched current one). Returns the journey id and report lines.
	 */
	const pAddImported = async (item, {reuseId}) => {
		const {journey} = item;
		let state = journey.state;
		const notes = [];
		if (party.status().source === "roster" && !party.choice().pending) {
			const roster = liveEngine.players;
			state.party = {source: "roster", ids: journey.players.map(p => p.id)};
			reconcileImportedRisk(state, journey.riskModifier, roster);
			const missing = journey.players.filter(p => !roster.some(r => r.id === p.id)).map(p => p.name);
			if (missing.length) notes.push(`Not in the Party Tracker's party: ${missing.join(", ")}. Their assignments are kept but hidden until they're back.`);
		} else {
			const current = party.manualList();
			const adopted = adoptManualPlayers(state, journey.players, current, {isDefault: sameManual(current, defaultManualParty())});
			state = adopted.state;
			state.party = {source: "manual", ids: adopted.manual.map(p => p.id)};
			if (adopted.added.length || !sameManual(current, adopted.manual)) {
				const result = await party.setManual(adopted.manual);
				if (result.error) throw new Error(result.error);
			}
			reconcileImportedRisk(state, journey.riskModifier, adopted.manual.map(mapManual));
			if (adopted.added.length) notes.push(`Added to the manual party: ${adopted.added.join(", ")}.`);
		}
		// Reopen even when reusing the key: the blank journey's players don't belong to this import.
		if (reuseId) {
			await store.pSet(journeyKey(reuseId), state);
			await pOpen(reuseId);
			return {id: reuseId, notes};
		}
		const id = `j${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
		index.ids.push({id, name: state.journeyName || ""});
		await store.pSet(journeyKey(id), state);
		return {id, notes};
	};

	/**
	 * Read the DM Screen save (never write it) and bring its old Journey Tracker journeys over.
	 * `auto`: the one-time offer on load — quiet when there is nothing to bring.
	 */
	const pImportDmScreen = async ({auto = false} = {}) => {
		if (importBusy) return;
		importBusy = true;
		try {
			const record = await pReadImportRecord();
			let save;
			try {
				save = await store.pGet(globalThis.VeCt?.STORAGE_DMSCREEN || DMSCREEN_STORAGE_KEY);
			} catch (err) {
				if (!auto) toast(`Couldn't read the DM Screen save (${getErrorMessage(err)}).`);
				return;
			}
			const all = extractDmScreenJourneys(save);
			const refs = freshRefs(all, record, index.ids);
			const players = party.status().source === "roster" && !party.choice().pending ? liveEngine.players : null;
			const plan = planImport(refs, players ? {players} : {});
			const markOffered = () => store.pSet(DM_IMPORT_KEY, {...record, offered: true}).catch(onStorageError);

			if (plan.mode === "none") {
				await markOffered();
				if (!auto) toast(all.length > refs.length ? "Everything from the DM Screen is already here." : "There are no Journey Tracker journeys in the DM Screen to import.");
				return;
			}
			let items = plan.items;
			if (plan.mode === "picker") {
				const chosen = await pPickImports(items);
				/* Asking counts as offering: "Not now" is an answer, and the switcher can bring them later. */
				if (!chosen) { await markOffered(); return; }
				items = items.filter(it => chosen.includes(it.sourcePath));
				if (!items.length) { await markOffered(); return; }
			}

			let reuseId = isPristine(liveEngine.s) ? index.current : null;
			const done = [];
			for (const item of items) {
				const {id, notes} = await pAddImported(item, {reuseId});
				reuseId = null;
				record.imported[item.sourcePath] = id;
				done.push({item, id, notes});
			}
			record.offered = true;
			await Promise.all([store.pSet(DM_IMPORT_KEY, record), pSaveIndex()]);

			if (done[0].id !== index.current) await pOpen(done[0].id);
			const names = done.map(d => d.item.name);
			setImportReport({
				names,
				from: done.map(d => `“${d.item.name}” came from ${d.item.label}${d.item.dayCount > 1 ? ` (Day ${d.item.dayCount})` : ""}.`),
				notes: [...new Set(done.flatMap(d => [...d.notes, ...d.item.journey.notes]))],
				unmapped: done.flatMap(d => d.item.journey.unmapped.map(u => (done.length > 1 ? {...u, label: `${d.item.name}: ${u.label}`} : u))),
			});
			toast(done.length === 1 ? `Imported “${names[0]}” from the DM Screen.` : `Imported ${done.length} journeys from the DM Screen.`);
		} finally {
			importBusy = false;
		}
	};
	hooks.journeys.pImportDmScreen = () => pImportDmScreen();

	await pOpen(index.current);
	globalThis.styleSwitcher?.addFnOnChangeTheme(schedule);
	initChrome();
	if (!(await pReadImportRecord()).offered) await pImportDmScreen({auto: true}).catch(err => toast(`Import stopped: ${getErrorMessage(err)}`));
}

const pWhenLoaded = () => (document.readyState === "complete"
	? Promise.resolve()
	: new Promise(resolve => window.addEventListener("load", resolve, {once: true})));

pWhenLoaded().then(pBoot).catch(err => {
	setTimeout(() => { throw err; });
	const app = document.getElementById("jt-app");
	if (app) app.textContent = `The Journey Tracker could not start: ${getErrorMessage(err)}`;
});
