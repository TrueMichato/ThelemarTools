import {BrewLocalLoadNotice} from "./utils-brew-ui-local.js";

const MIB = 1024 * 1024;
const MAX_BYTES = 96 * MIB;
const MAX_FILES = 256;

async function pForEachLimited (values, fn) {
	const queue = values.values();
	await Promise.all(Array.from({length: 4}, async () => {
		for (const value of queue) await fn(value);
	}));
}

export function isPublicBookUrl (url) {
	if (!/^https:\/\/raw\.githubusercontent\.com\/TheGiddyLimit\/(?:homebrew|unearthed-arcana)\/(?:master|refs\/heads\/master|[a-f0-9]{40})\/[^?#\\]+\.json$/i.test(url)) return false;
	return !/(?:^|\/)(?:\.|%2e){1,2}\/|%(?:2f|5c)|[\r\n\t]/i.test(url);
}

async function pDigest (text) {
	const bytes = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return {hash: [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join(""), size: bytes.length};
}

// Separate from StorageUtil: disposable public files are neither personal state nor exportable.
export class PublicBookStore {
	constructor () {
		this._name = `thelemar.publicBooks:${new URL(".", document.baseURI).pathname}`;
	}

	async _pTransaction (mode, run) {
		return new Promise((resolve, reject) => {
			const open = indexedDB.open(this._name, 1);
			let isDone = false;
			let tx;
			const finish = (error, result) => {
				isDone = true;
				clearTimeout(timer);
				if (error) reject(error);
				else resolve(result);
			};
			const timer = setTimeout(() => {
				tx?.abort();
				finish(new Error("Book storage timed out."));
			}, 8000);
			open.onupgradeneeded = () => {
				open.result.createObjectStore("sets");
				open.result.createObjectStore("files");
			};
			open.onerror = () => finish(open.error);
			open.onsuccess = () => {
				const db = open.result;
				if (isDone) return db.close();
				tx = db.transaction(["sets", "files"], mode);
				db.close();
				const sets = tx.objectStore("sets");
				const files = tx.objectStore("files");
				const req = sets.get("current");
				let result;
				req.onsuccess = () => {
					try {
						result = run({sets, files, current: req.result ?? {revision: 0}});
					} catch (e) {
						tx.abort();
						finish(e);
					}
				};
				tx.onabort = () => finish(tx.error || new Error("Book storage aborted."));
				tx.oncomplete = () => finish(null, result);
			};
		});
	}

	async pRead () {
		return this._pTransaction("readonly", ({files, current}) => {
			const bodies = new Map();
			const hashes = [current.active, current.staged].flatMap(set => set?.entries.map(it => it.hash) ?? []);
			for (const hash of new Set(hashes)) {
				const req = files.get(hash);
				req.onsuccess = () => bodies.set(hash, req.result);
			}
			return {current, bodies};
		});
	}

	async pWrite ({revision, active, staged, bodies = new Map()} = {}) {
		// A clear is unconditional, but leaves a tombstone for writers already downloading.
		return this._pTransaction("readwrite", ({sets, files, current}) => {
			if (revision != null && current.revision !== revision) throw new Error("Books changed in another tab.");
			const next = {revision: current.revision + 1, active, staged};
			const keep = new Set([active, staged].flatMap(set => set?.entries.map(it => it.hash) ?? []));
			if (!keep.size) files.clear();
			else {
				const keys = files.getAllKeys();
				keys.onsuccess = () => {
					for (const hash of keys.result) if (!keep.has(hash)) files.delete(hash);
				};
				for (const [hash, text] of bodies) if (keep.has(hash)) files.put(text, hash);
			}
			sets.put(next, "current");
			return next;
		});
	}
}

function getSources (book) {
	const sources = book?._meta?.sources;
	if (!Array.isArray(sources) || !sources.length || sources.some(it => typeof it?.json !== "string" || !it.json.trim())) throw new Error("Missing book source IDs.");
	return sources.map(it => it.json.toLowerCase()).sort();
}

// Never put these requests into DataUtil._loading or its mutable JSON/merge caches.
class PublicFiles {
	_raw = new Map();
	_pending = new Map();
	_indexes = new Map();
	_size = 0;

	constructor ({snapshot = null, bodies, previous = null} = {}) {
		this._snapshot = snapshot;
		this._bodies = bodies;
		this._previous = previous;
	}

	async _pRead (url) {
		if (!isPublicBookUrl(url) || this._pending.size >= MAX_FILES) throw new Error("Unsupported public book address or too many files.");
		const ref = this._snapshot?.entries.find(it => it.url === url);
		let text;
		if (this._snapshot) {
			text = this._bodies.get(ref?.hash);
			if (typeof text !== "string" || (await pDigest(text)).hash !== ref.hash) throw new Error("Incomplete saved books.");
		} else {
			const response = await fetch(url, {cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(15000)});
			if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error(`Book request failed (${response.status}).`);
			text = await response.text();
		}
		this._size += text.length;
		if (this._size > MAX_BYTES) throw new Error("Public books exceed the storage limit.");
		this._raw.set(url, text);
		return text;
	}

	async pRead (url) {
		if (!this._pending.has(url)) this._pending.set(url, this._pRead(url));
		return this._pending.get(url);
	}

	async pBook (url, source) {
		const json = JSON.parse(await this.pRead(url));
		const ids = getSources(json);
		const previous = this._previous?.entries.find(it => it.url === url);
		if (source && !ids.includes(source.toLowerCase())) throw new Error(`Wrong parent for ${source}.`);
		if (previous && JSON.stringify(previous.ids) !== JSON.stringify(ids)) throw new Error("Book source IDs changed.");
		return json;
	}

	async pRefresh (active) {
		await pForEachLimited(active.entries, async ({url, ids}) => {
			if (ids) await this.pBook(url);
			else {
				const index = JSON.parse(await this.pRead(url));
				if (!index || typeof index !== "object" || Array.isArray(index)) throw new Error("Invalid book source index.");
				this._indexes.set(url, index);
			}
		});
	}

	async pSourceUrl (util, source) {
		const url = util.getFileUrl("_generated/index-sources.json");
		const text = await this.pRead(url);
		if (!this._indexes.has(url)) {
			const index = JSON.parse(text);
			if (!index || typeof index !== "object" || Array.isArray(index) || Object.values(index).some(it => typeof it !== "string")) throw new Error("Invalid book source index.");
			this._indexes.set(url, index);
		}
		return util.getSourceUrlFromIndex(source, this._indexes.get(url));
	}

	async pManifest (config) {
		const bodies = new Map();
		let size = 0;
		const entries = [];
		for (const [url, text] of this._raw) {
			const digest = await pDigest(text);
			const ids = this._indexes.has(url) ? null : getSources(JSON.parse(text));
			entries.push({url, hash: digest.hash, ids});
			if (!this._previous?.entries.some(it => it.hash === digest.hash) && !bodies.has(digest.hash)) {
				size += digest.size;
				bodies.set(digest.hash, text);
			}
		}
		if (size > MAX_BYTES) throw new Error("Public books exceed the storage limit.");
		if (size && navigator.storage?.estimate) {
			const {usage, quota} = await navigator.storage.estimate();
			if (quota - usage < size * 2 + 8 * MIB) throw new DOMException("Keep space for saves.", "QuotaExceededError");
		}
		return {set: {config, entries}, bodies};
	}
}

export class BrewPublicCache {
	_store = new PublicBookStore();
	_status = {source: "network", phase: "loading", revision: 0, files: 0, reason: null};
	isEnabled = false;

	constructor (utils) { this._utils = utils; }

	getStatus () { return {...this._status}; }

	_set (phase, reason = null) {
		Object.assign(this._status, {phase, reason});
		if (phase === "failed" || phase === "staged") this._notice ||= BrewLocalLoadNotice.show(this._utils.last());
		this._notice?.render();
	}

	_fail (error, reason = "storage") {
		if (this._invalid && this._status.phase === "cleared") return;
		// eslint-disable-next-line no-console
		console.warn("[Public books]", error);
		this._set("failed", error.name === "QuotaExceededError" ? "quota" : reason);
	}

	invalidate () {
		this._invalid = true;
		this.isEnabled = false;
		this._set("disabled");
	}

	pPrepare () {
		return this._pPreparing ||= this._pPrepare();
	}

	async _pPrepare () {
		const inputs = await Promise.all(this._utils.map(async util => {
			const [urls, root] = await Promise.all([util._pGetLocalBookUrls(), util.pGetCustomUrl()]);
			return {util, urls, root};
		}));
		if (inputs.some(({root, urls}) => root || urls.some(url => /^https?:/i.test(url) && !isPublicBookUrl(url)))
			|| !inputs.some(({urls}) => urls.some(isPublicBookUrl))) return this.invalidate();

		this.isEnabled = true;
		this._inputs = inputs;
		const read = this._store.pRead().catch(e => { this._readError = e; });
		await Promise.all(inputs.map(async input => {
			const {util, urls} = input;
			const [installed, local] = await Promise.all([
				util._pGetBrewRaw(),
				Promise.all(urls.map(url => isPublicBookUrl(url) ? null : util._pLoadLocalBrewEntry(url))),
			]);
			Object.assign(input, {installed, local});
		}));
		const saved = await read;
		if (saved) {
			this._current = saved.current;
			this._status.revision = saved.current.revision;
			try {
				this._config = (await pDigest(JSON.stringify(inputs.map(({urls, installed, local}) => [urls, installed, local.map(it => it?.brew?.body)])))).hash;
			} catch (e) { this._readError = e; }
		}

		for (const source of ["staged", "active", "network"]) {
			const snapshot = this._current?.[source];
			if (source !== "network" && (!snapshot || snapshot.config !== this._config)) continue;
			const books = new PublicFiles({snapshot, bodies: saved?.bodies});
			const rows = await this._pBuild(books);
			const isComplete = rows.every(row => !row.error && row.entries.every(it => it.brew));
			if (!isComplete && snapshot) {
				this._rejected = source;
				continue;
			}
			if (this._invalid) return;
			this._status.source = source;
			this._books = books;
			this._complete = isComplete;
			for (const {util, entries, brews, merged, error} of rows) {
				util._setLocalBrewEntries(entries);
				util._cache_brews = brews;
				util._preparedBooks = {merged, error};
				if (entries.some(it => !it.brew)) this._notice = util._localBrewNotice = BrewLocalLoadNotice.show(util);
			}
			break;
		}
	}

	async _pBuild (books) {
		const rows = await Promise.all(this._inputs.map(async ({util, installed, local, urls}) => {
			const entries = await urls.pMap((url, i) => local[i] ?? util._pLoadLocalBrewEntry(url, {books}));
			const brews = [...installed, ...entries.map(it => it.brew)].filter(it => it?.body?._meta?.sources?.length);
			return {util, entries, brews};
		}));
		const context = (path = []) => ({
			copyCaches: new Map(),
			pLoadSource: async source => {
				for (const {util, brews} of rows) {
					const existing = brews.find(it => it.body._meta.sources.some(src => src.json === source));
					if (existing) return MiscUtil.copyFast(existing.body);
					const url = await books.pSourceUrl(util, source);
					if (!url) continue;
					if (path.includes(url) || path.length >= 32) throw new Error("Circular or overlong book dependency.");
					const json = await books.pBook(url, source);
					return DataUtil.pDoMetaMerge(url, json, {brewContext: context([...path, url])});
				}
				throw new Error(`Missing source: ${source}`);
			},
		});
		for (const row of rows) {
			try {
				row.merged = await row.util._pMergeBooks(row.brews, context());
			} catch (e) { row.error = e; }
		}
		return rows;
	}

	onCatalogReady (isUsable) {
		if (!this.isEnabled) return;
		this._usable = isUsable && this._complete && this._utils.every(it => it.getLocalBrewLoadStatus()?.processing === "merged");
		if (!this._usable) return this._set("failed", "catalog");
		if (this._readError) return this._fail(this._readError);
		this._set("saving");
		this._pSaving = this._pSave().catch(e => this._fail(e));
	}

	async _pSave () {
		if (this._status.source === "network") {
			const {set, bodies} = await this._books.pManifest(this._config);
			if (this._invalid) return;
			this._current = await this._store.pWrite({revision: this._current.revision, active: set, bodies});
		} else if (this._status.source === "staged" || this._rejected) {
			this._current = await this._store.pWrite({revision: this._current.revision, active: this._current[this._status.source]});
		}
		if (this._invalid) return;
		this._books = null;
		this._status.revision = this._current.revision;
		this._status.files = this._current.active.entries.length;
		if (this._rejected) return this._set("failed", "update");
		if (this._status.source === "network") return this._set("ready");
		this._set("checking");
		setTimeout(() => this.pRetry(), 0);
	}

	pRetry () {
		if (this._invalid) return Promise.resolve();
		if (this._pChecking) return this._pChecking;
		this._set("checking");
		this._pChecking = this._pCheck()
			.catch(e => this._fail(e, this._usable ? "update" : "retry"))
			.finally(() => this._pChecking = null);
		return this._pChecking;
	}

	async _pCheck () {
		await this._pSaving;
		if (this._invalid) return;
		if (!this._usable) {
			const rows = await this._pBuild(new PublicFiles());
			if (this._invalid) return;
			if (rows.some(row => row.error || row.entries.some(it => !it.brew))) return this._set("failed", "retry");
			// A successful recovery probe is not a verified Sheet catalog.
			return this._set("staged", "reopen");
		}
		if (this._readError) return this._fail(this._readError);
		if (this._books) return this._pSave();
		const {active, revision} = this._current;
		const books = new PublicFiles({previous: active});
		await books.pRefresh(active);
		const {set, bodies} = await books.pManifest(this._config);
		if (this._invalid) return;
		if (set.entries.every(it => active.entries.some(prev => it.url === prev.url && it.hash === prev.hash))) return this._set("ready");
		this._current = await this._store.pWrite({revision, active, staged: set, bodies});
		if (this._invalid) return;
		this._status.revision = this._current.revision;
		this._set("staged");
	}

	async pClear () {
		this._invalid = true;
		try {
			const {revision} = await this._store.pWrite();
			Object.assign(this._status, {revision, files: 0});
			this._set("cleared");
		} catch (e) { this._fail(e); }
		return this.getStatus();
	}
}
