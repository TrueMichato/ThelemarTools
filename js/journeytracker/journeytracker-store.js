import {DEFAULT_STORAGE_KEY, STATE_VERSION} from "./journeytracker-engine.js";
import {DISPLAY_NAMES_KEY, MANUAL_KEY} from "./journeytracker-party.js";

export const INDEX_KEY = `${DEFAULT_STORAGE_KEY}.index`;
export const DM_IMPORT_KEY = `${DEFAULT_STORAGE_KEY}.dmImport`;
export const MAIN_ID = "main";
export const journeyKey = id => id === MAIN_ID ? DEFAULT_STORAGE_KEY : `${DEFAULT_STORAGE_KEY}.${id}`;
const sharedKeys = new Set([INDEX_KEY, DM_IMPORT_KEY, MANUAL_KEY, DISPLAY_NAMES_KEY]);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const conflict = () => Object.assign(new Error("The saved journey changed or was deleted. Export your draft before reloading."), {conflict: true});

export function normaliseIndex (raw) {
	if (raw == null) return {ids: [{id: MAIN_ID, name: ""}], current: MAIN_ID};
	if (!Array.isArray(raw.ids) || !raw.ids.length || raw.ids.some(row => typeof row?.id !== "string" || !row.id || sharedKeys.has(journeyKey(row.id)))
		|| new Set(raw.ids.map(row => row.id)).size !== raw.ids.length) throw new Error("The saved journey list is unreadable.");
	const ids = raw.ids.map(row => ({...row, name: typeof row.name === "string" ? row.name : ""}));
	return {...raw, ids, current: ids.some(row => row.id === raw.current) ? raw.current : ids[0].id};
}

export const pReadIndex = async backend => normaliseIndex(await backend.pGet(INDEX_KEY));

export async function pReadJourney (backend, id) {
	const index = await pReadIndex(backend);
	const entry = index.ids.find(row => row.id === id);
	if (!entry) throw conflict();
	const state = await backend.pGet(journeyKey(id));
	// Old untouched journeys only have an unnamed index row.
	if (state == null && entry.name) throw conflict();
	if (state != null && (state.v !== STATE_VERSION || !Array.isArray(state.segments))) throw new Error("The saved journey is not a readable v1 journey.");
	return {index, state: state ?? null};
}

/** One instance per load. The caller holds the record grant(s) before taking the brief shared index lock. */
export function createJourneyStore ({backend, id, state, assertOwner, withIndexLock, onSaved, trackWrite}) {
	const key = journeyKey(id);
	let accepted = state;
	let tail = null;

	async function write (k, value) {
		await assertOwner();
		if (value == null) await backend.pRemove(k);
		else await backend.pSet(k, value);
	}

	// A rename, import or deletion touches several v1 keys. Compensate only our exact writes,
	// still under the same locks. Never replace an unexpected value, even during recovery.
	async function commit (changes, validate) {
		const written = [];
		if (changes.length > 1) {
			for (const [k, before] of changes) if (!same(await backend.pGet(k), before)) throw conflict();
		}
		try {
			if (validate) await validate();
			for (const [k, before, after] of changes) {
				if (!same(await backend.pGet(k), before)) throw conflict();
				if (same(before, after)) continue;
				// StorageUtil can reject metadata cleanup after the value was already removed.
				written.push([k, before, after]);
				await write(k, after);
				if (!same(await backend.pGet(k), after)) throw new Error("The browser did not verify the save.");
			}
			if (validate) await validate();
			await assertOwner();
		} catch (err) {
			let failed;
			for (const [k, before, after] of written.reverse()) {
				try {
					const actual = await backend.pGet(k);
					if (same(actual, before)) continue;
					if (!same(actual, after)) throw conflict();
					await write(k, before);
					if (!same(await backend.pGet(k), before)) throw conflict();
				} catch (recoveryError) {
					failed = recoveryError;
				}
			}
			if (failed) throw Object.assign(new Error(`Save could not be verified. Export before reloading. ${failed.message}`), {conflict: true});
			throw err;
		}
	}

	const shared = (fn, validate) => trackWrite(withIndexLock(async () => {
		await assertOwner();
		const before = await backend.pGet(INDEX_KEY);
		const index = normaliseIndex(before);
		const changes = [];
		await fn(index, changes);
		if (!same(index, before)) changes.push([INDEX_KEY, before, index]);
		await commit(changes, validate);
		return index;
	}));

	const requireRow = (index, target) => {
		const row = index.ids.find(row => row.id === target);
		if (!row) throw conflict();
		return row;
	};

	async function save (value) {
		const change = [key, accepted, value];
		const name = value.journeyName || "";
		if ((accepted?.journeyName || "") !== name) {
			await shared((index, changes) => {
				const row = requireRow(index, id);
				if (row.name !== (accepted?.journeyName || "")) throw conflict();
				row.name = name;
				changes.push(change);
			});
		} else {
			requireRow(await pReadIndex(backend), id);
			await commit([change]);
		}
		accepted = value;
		onSaved();
	}

	return {
		get: k => backend.pGet(k),
		set (k, value) {
			if (k !== key) throw conflict();
			// An earlier failure stops the whole queue. Retry explicitly saves the latest draft.
			const next = (tail || Promise.resolve()).then(() => save(value)).finally(() => {
				if (tail === next) tail = null;
			});
			tail = next;
			return trackWrite(next);
		},
		accepted: () => accepted,
		pGet: k => backend.pGet(k),
		async pUpdate (k, update) {
			if (k !== MANUAL_KEY && k !== DISPLAY_NAMES_KEY) throw conflict();
			let after;
			await shared(async (index, changes) => {
				requireRow(index, id);
				const before = await backend.pGet(k);
				after = update(before);
				changes.push([k, before, after]);
			});
			onSaved();
			return after;
		},
		pSelect: opened => shared((index, changes) => {
			const row = requireRow(index, id);
			if (!same(row, requireRow(opened, id))) throw conflict();
			changes.push([key, accepted, accepted]);
			row.name = accepted?.journeyName || "";
			index.current = id;
		}),
		pDelete: (target, snapshot) => shared((index, changes) => {
			const row = requireRow(index, target);
			if (target === id || !same(row, snapshot.index.ids.find(j => j.id === target))) throw conflict();
			index.ids = index.ids.filter(j => j.id !== target);
			if (index.current === target) index.current = id;
			changes.push([journeyKey(target), snapshot.state, null]);
		}),
		pDismissImport: check => trackWrite(withIndexLock(async () => {
			await assertOwner();
			const record = await backend.pGet(DM_IMPORT_KEY);
			if (record?.offered) return;
			await commit([[DM_IMPORT_KEY, record, {imported: {}, ...record, offered: true}]], check);
		})),
		// New IDs have temporary record grants. A saved journey, even a blank one, is never a placeholder.
		async pAdd (items, {record, nextRecord, manual, nextManual, validate} = {}) {
			const reuse = items.find(item => item.id === id);
			const index = await shared((index, changes) => {
				requireRow(index, id);
				if (reuse && (id !== MAIN_ID || accepted != null || index.ids.length !== 1)) throw conflict();
				if (nextRecord && !reuse) changes.push([key, accepted, accepted]);
				for (const item of items) {
					const name = item.state.journeyName || "";
					if (item.id === id) requireRow(index, id).name = name;
					else {
						if (index.ids.some(j => j.id === item.id) || sharedKeys.has(journeyKey(item.id))) throw conflict();
						index.ids.push({id: item.id, name});
					}
					changes.push([journeyKey(item.id), item.id === id ? accepted : null, item.state]);
				}
				if (manual !== undefined || nextManual) changes.push([MANUAL_KEY, manual, nextManual ?? manual]);
				if (nextRecord) changes.push([DM_IMPORT_KEY, record, nextRecord]);
			}, validate);
			if (reuse) accepted = reuse.state;
			if (reuse || nextManual) onSaved();
			return index;
		},
	};
}
