// Journey Tracker page entry point (journeytracker.html).
//
// Wires the pure engine (journeytracker-engine.js) to the views (journeytracker-ui-*.js):
//   - the colour theme goes on #jt-root before the page is shown, so it never paints in the default first;
//   - every journey is one engine saved through StorageUtil (IndexedDB via localforage, as the Encounter Workspace and
//     the DM Screen do) — journeys can be large, and localStorage is shared with the rest of the site's 5 MB budget;
//   - the party comes from the Party Tracker's roster, or the manual party when there is none (journeytracker-party.js).
import {JourneyEngine, DEFAULT_STORAGE_KEY, STATE_VERSION} from "./journeytracker/journeytracker-engine.js";
import {setEngine, party, hooks, schedule, toast, themeModel, themeRoot, e as liveEngine} from "./journeytracker/journeytracker-ui-core.js";
import {initChrome, downloadText} from "./journeytracker/journeytracker-ui-render.js";
import {createPartyAdapter} from "./journeytracker/journeytracker-party.js";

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

async function pBoot () {
	const store = globalThis.StorageUtil;
	const storage = {get: (k) => store.pGet(k), set: (k, v) => store.pSet(k, v)};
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

	const adapter = createPartyAdapter({store, onChange: schedule});
	Object.assign(party, {
		nameFor: adapter.nameFor,
		status: adapter.status,
		manualList: adapter.manualList,
		setManual: adapter.setManual,
		newManualId: adapter.newManualId,
	});

	let unsubName = null;
	let started = false;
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
		pSaveIndex();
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

	await pOpen(index.current);
	globalThis.styleSwitcher?.addFnOnChangeTheme(schedule);
	initChrome();
}

const pWhenLoaded = () => (document.readyState === "complete"
	? Promise.resolve()
	: new Promise(resolve => window.addEventListener("load", resolve, {once: true})));

pWhenLoaded().then(pBoot).catch(err => {
	setTimeout(() => { throw err; });
	const app = document.getElementById("jt-app");
	if (app) app.textContent = `The Journey Tracker could not start: ${getErrorMessage(err)}`;
});
