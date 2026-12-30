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
				if (tx) tx.abort();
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
			if (revision != null && current.revision !== revision) throw new DOMException("Books changed in another tab.", "InvalidStateError");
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

function getDeclaredDependencies ({_meta}) {
	return [
		...Object.values(_meta?.dependencies || {}).flat(),
		...Object.values(_meta?.includes || {}).flat(),
		...Object.values(_meta?.otherSources || {}).flatMap(it => Object.keys(it)),
	];
}

// Do not let a truncated update silently remove an existing class or feature.
function getRuleKeys (book) {
	return ["class", "subclass", "classFeature", "subclassFeature"].flatMap(prop =>
		(book[prop] || []).flatMap(it => {
			const key = `${prop}:${UrlUtil.URL_TO_HASH_BUILDER[prop](it)}`;
			const features = it[`${prop}Features`] ?? it.entries;
			// A reference can legitimately replace literal content; validate
			// its target in the next document's scoped merge.
			return features?.length || it._copy ? [key, `${key}:content`] : [key];
		}));
}

function getRuleCounts (rules) {
	const counts = new Map();
	for (const keys of rules.values()) {
		for (const key of keys) counts.set(key, (counts.get(key) || 0) + 1);
	}
	return counts;
}

function getIndependentBooks (brews, unavailable) {
	const missing = new Set([...unavailable].map(it => it.toLowerCase()));
	const docs = brews.map(brew => {
		const ids = getSources(brew.body);
		const parents = Object.values(brew.body).filter(Array.isArray).flatMap(entries => entries.map(it => it?._copy?.source).filter(Boolean));
		const dependencies = [...ids, ...getDeclaredDependencies(brew.body), ...parents].map(it => it.toLowerCase());
		return {brew, ids, dependencies};
	});
	let remaining = docs;
	for (;;) {
		const next = remaining.filter(({ids, dependencies}) => {
			if (!dependencies.some(it => missing.has(it))) return true;
			ids.forEach(it => missing.add(it));
			return false;
		});
		if (next.length === remaining.length) return next.map(it => it.brew);
		remaining = next;
	}
}

function getSourcesByBook (brews) {
	const bySource = new Map();
	for (const {body} of brews) {
		for (const {json} of body._meta.sources) if (!bySource.has(json)) bySource.set(json, body);
	}
	return bySource;
}

// Never put these requests into DataUtil._loading or its mutable JSON/merge caches.
class PublicFiles {
	_raw = new Map();
	_pending = new Map();
	_indexes = new Map();
	_ids = new Map();
	_size = 0;
	_controllers = new Set();
	lookups = new Set();
	declared = new Set();
	rules = new Map();

	constructor ({snapshot = null, bodies, previous = null, isRetry = false} = {}) {
		this._snapshot = snapshot;
		this._bodies = bodies;
		this._previous = previous;
		this._isRetry = isRetry;
	}

	async _pFetch (url, signal) {
		const options = {
			cache: this._isRetry ? "reload" : "default",
			credentials: "omit",
			redirect: "error",
			referrerPolicy: "no-referrer",
			signal,
		};
		// Preserve the loader's public mirrors on cold loads and explicit retries.
		// A background check must not replace a good set with a lagging mirror.
		let response;
		try {
			response = await fetch(url, options);
		} catch (e) {
			if (signal.aborted || this._previous) throw e;
		}
		if (!this._previous && (!response || response.status === 429)) {
			const fallback = new DataUtil._OptionalJsonResponse({url, status: response?.status || 0, error: "Public book unavailable"});
			try {
				response = await fetch(fallback.getJsDelivrUrl(), options);
			} catch (e) {
				if (signal.aborted) throw e;
			}
			if (!response?.ok) response = await fetch(fallback.getGithackUrl(), options);
		}
		if (!response.ok || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error(`Book request failed (${response.status}).`);
		if (/\b(?:no-store|private)\b/i.test(response.headers.get("cache-control"))) this.noStore = true;
		return response.text();
	}

	async _pRead (url) {
		if (this._aborted) throw new DOMException("Book check cancelled.", "AbortError");
		if (!isPublicBookUrl(url) || this._pending.size >= MAX_FILES) throw new Error("Unsupported public book address or too many files.");
		const ref = this._snapshot?.entries.find(it => it.url === url);
		let text;
		if (this._snapshot) {
			text = this._bodies.get(ref?.hash);
			if (typeof text !== "string" || (await pDigest(text)).hash !== ref.hash) throw new Error("Incomplete saved books.");
		} else {
			const controller = new AbortController();
			this._controllers.add(controller);
			const timeout = setTimeout(() => controller.abort(), 15000);
			try {
				text = await this._pFetch(url, controller.signal);
			} finally {
				clearTimeout(timeout);
				this._controllers.delete(controller);
			}
		}
		this._size += text.length;
		if (this._size > MAX_BYTES) throw new Error("Public books exceed the storage limit.");
		this._raw.set(url, text);
		return text;
	}

	abort () {
		this._aborted = true;
		for (const controller of this._controllers) controller.abort();
	}

	async pRead (url) {
		if (!this._pending.has(url)) {
			this._pending.set(url, this._pRead(url).catch(e => {
				if (!this._aborted && isPublicBookUrl(url)) this.failedFile ||= UrlUtil.getFilename(url);
				throw e;
			}));
		}
		return this._pending.get(url);
	}

	async pBook (url, source) {
		const json = JSON.parse(await this.pRead(url));
		const ids = getSources(json);
		const previous = (this._previous || this._snapshot)?.entries.find(it => it.url === url);
		if (source && !ids.includes(source.toLowerCase())) throw new Error(`Wrong parent for ${source}.`);
		if (previous && JSON.stringify(previous.ids) !== JSON.stringify(ids)) throw new Error("Book source IDs changed.");
		this._ids.set(url, ids);
		this.rules.set(url, getRuleKeys(json));
		getDeclaredDependencies(json).forEach(it => this.declared.add(it));
		return json;
	}

	async pResolve (rows, source) {
		this.lookups.add(source);
		for (const {util, bySource} of rows) {
			const existing = bySource.get(source);
			if (existing) return {existing};
			const url = await this.pSourceUrl(util, source);
			if (url) return {url};
		}
		return null;
	}

	// Follow the actual external lookups again, including changed paths in either
	// index. New declarations are only prefetched; the real merge runs on next open.
	async pRefresh ({rows, direct, lookups, declared, rules}) {
		await pForEachLimited([...direct], url => this.pBook(url));
		for (;;) {
			const added = [...this.declared].filter(it => !declared.has(it) && !SourceUtil.isSiteSource(it));
			const pending = [...new Set([...lookups, ...added])].filter(it => !this.lookups.has(it));
			if (!pending.length) break;
			if (this.lookups.size + pending.length > MAX_FILES) throw new Error("Too many book dependencies.");
			await pForEachLimited(pending, async source => {
				try {
					const target = await this.pResolve(rows, source);
					if (target?.url) await this.pBook(target.url, source);
					if (!target && lookups.has(source)) throw new Error("Missing book dependency.");
				} catch (e) {
					this.failedSource ||= source;
					throw e;
				}
			});
		}
		const before = getRuleCounts(rules);
		const next = getRuleCounts(this.rules);
		for (const [key, count] of before) {
			if ((next.get(key) || 0) < count) throw new Error("Missing class or feature in updated books.");
		}
		for (const [key, count] of next) {
			if (count > 1 && count > (before.get(key) || 0)) throw new Error("Duplicate class or feature in updated books.");
		}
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
		if (this.noStore) throw new DOMException("A publisher disallows storage.", "NotAllowedError");
		const bodies = new Map();
		let size = 0;
		const entries = [];
		for (const [url, text] of this._raw) {
			const digest = await pDigest(text);
			const ids = this._ids.get(url) ?? null;
			entries.push({url, ...digest, ids});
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

	getStatus () {
		const entries = [this._current?.active, this._current?.staged].flatMap(it => it?.entries || []);
		const sizes = new Map(entries.map(it => [it.hash, it.size]));
		const bytes = [...sizes.values()].reduce((total, size) => total + size, 0);
		return {...this._status, bytes: Number.isFinite(bytes) ? bytes : null};
	}

	_set (phase, reason = null) {
		Object.assign(this._status, {phase, reason});
		if (phase === "failed" || phase === "staged") this._notice ||= BrewLocalLoadNotice.show(this._utils.last());
		this._notice?.render();
	}

	_fail (error, reason = "storage") {
		if (this._invalid) return;
		// eslint-disable-next-line no-console
		console.warn("[Public books]", error);
		if (error.name === "InvalidStateError") return this._set("failed", "changed");
		if (error.name === "NotAllowedError") return this._set("failed", "policy");
		this._set("failed", error.name === "QuotaExceededError" ? "quota" : reason);
	}

	invalidate () {
		this._refresh?.abort();
		this._invalid = true;
		this.isEnabled = false;
		this._set("disabled");
	}

	pPrepare () {
		return this._pPreparing ||= this._pPrepare();
	}

	async _pPrepare () {
		const inputs = await Promise.all(this._utils.map(async util => {
			const root = await util.pGetCustomUrl();
			try {
				return {util, urls: await util._pGetLocalBookUrls(), root};
			} catch (e) {
				// A missing site index is not an empty configuration or permission to
				// replay an old one. Let the other index and core rules load normally.
				// eslint-disable-next-line no-console
				console.warn("Could not load book index:", e);
				const url = `${Renderer.get().baseUrl}${util._PATH_LOCAL_INDEX}`;
				util._setLocalBrewEntries([{url, filename: util._PATH_LOCAL_INDEX, isIndex: true, brew: null}]);
				util._localBrewNotice = BrewLocalLoadNotice.show(util);
				return {util, urls: null, root};
			}
		}));
		if (inputs.some(({root, urls, util}) => root || !urls || util._brewsTemp.length || urls.some(url => /^https?:/i.test(url) && !isPublicBookUrl(url)))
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
				this._installed = (await pDigest(JSON.stringify(inputs.map(it => it.installed)))).hash;
				const files = inputs.map(({urls, local}) => [urls, local.map(it => it?.brew?.body)]);
				this._config = (await pDigest(JSON.stringify([1, this._installed, files]))).hash;
			} catch (e) { this._readError = e; }
		}

		// A failed Sheet projection must restart before any actor/UI exists, as the
		// item renderer, hover caches and State have already seen the candidate.
		const rollback = history.state?.publicBooksRollback;
		if (rollback != null) {
			const {publicBooksRollback, ...state} = history.state;
			history.replaceState(state, "");
			if (rollback === this._current?.revision) this._rejected = "staged";
		}
		for (const source of ["staged", "active", "network"]) {
			if (source === this._rejected) continue;
			const snapshot = this._current?.[source];
			if (source !== "network" && (!snapshot || !this._config || snapshot.config !== this._config)) continue;
			const books = new PublicFiles({snapshot, bodies: saved?.bodies});
			const rows = await this._pBuild(books, {isRecoverIndependent: !snapshot});
			const isComplete = rows.every(row => !row.error && row.entries.every(it => it.brew));
			if (!isComplete && snapshot) {
				this._rejected = source;
				continue;
			}
			if (this._invalid) return;
			this._status.source = source;
			this._status.failedFile = books.failedFile;
			this._status.failedSource = books.failedSource;
			this._books = books;
			const {lookups, declared, rules} = books;
			this._graph = {
				lookups,
				declared,
				rules,
				direct: new Set(inputs.flatMap(it => it.urls.filter(isPublicBookUrl))),
				rows: rows.map(({util, bySource}) => ({util, bySource: new Map([...bySource.keys()].map(key => [key, true]))})),
			};
			this._complete = isComplete;
			for (const {util, entries, brews, merged, error, survivors} of rows) {
				util._setLocalBrewEntries(entries);
				util._cache_brews = brews;
				util._preparedBooks = {merged, error, survivors};
				if (entries.some(it => !it.brew)) this._notice = util._localBrewNotice = BrewLocalLoadNotice.show(util);
			}
			break;
		}
	}

	async _pBuild (books, {isRecoverIndependent = false, isRetry = false} = {}) {
		const rows = await Promise.all(this._inputs.map(async ({util, installed, local, urls}) => {
			const entries = await urls.pMap((url, i) => {
				if (local[i]) return isRetry && !local[i].brew ? util._pLoadLocalBrewEntry(url, {isRetry}) : local[i];
				if (isRetry && util._brewProcessing === "merged" && util._localBrewEntries[i].brew) return util._localBrewEntries[i];
				return util._pLoadLocalBrewEntry(url, {books});
			});
			const brews = [...installed, ...entries.map(it => it.brew)].filter(it => it?.body?._meta?.sources?.length);
			return {util, entries, brews, bySource: getSourcesByBook(brews)};
		}));
		const context = (path = []) => {
			const failures = new Set();
			const pending = new Map();
			const pLoad = async source => {
				const target = await books.pResolve(rows, source);
				if (!target) throw new Error(`Missing source: ${source}`);
				if (target.existing) return MiscUtil.copyFast(target.existing);
				const {url} = target;
				if (path.includes(url) || path.length >= 32) throw new Error("Circular or overlong book dependency.");
				const json = await books.pBook(url, source);
				return DataUtil.pDoMetaMerge(url, json, {brewContext: context([...path, url])});
			};
			return {
				copyCaches: new Map(),
				failures,
				pending,
				pLoadSource: source => {
					if (!pending.has(source)) {
						pending.set(source, pLoad(source).catch(e => {
							failures.add(source);
							books.failedSource ||= source;
							throw e;
						}));
					}
					return pending.get(source);
				},
			};
		};
		const pMerge = async (util, brews, scope) => {
			const merged = await util._pMergeBooks(brews, scope);
			for (const prop of ["classFeature", "subclassFeature"]) {
				for (const it of merged[prop] || []) if (it._copy?.source) scope.failures.add(it._copy.source);
			}
			if (scope.failures.size) throw new Error("Unresolved class feature reference.");
			return merged;
		};
		for (const row of rows) {
			const scope = context();
			try {
				row.merged = await pMerge(row.util, row.brews, scope);
			} catch (e) {
				row.error = e;
				// Promise.all rejects at the first miss. Wait for the other requests
				// before excluding their dependents, then make at most one salvage pass.
				if (!isRecoverIndependent || !scope.failures.size) continue;
				await Promise.allSettled(scope.pending.values());
				try {
					row.survivors = getIndependentBooks(row.brews, scope.failures);
					if (row.survivors.length && row.survivors.length < row.brews.length) {
						row.merged = await pMerge(row.util, row.survivors, context());
					}
				} catch (recoveryError) { row.error = recoveryError; }
			}
		}
		return rows;
	}

	rejectStaged () {
		if (this._status.source !== "staged" || this._invalid) return false;
		this._invalid = true;
		history.replaceState({...history.state, publicBooksRollback: this._current.revision}, "");
		location.reload();
		return true;
	}

	onCatalogReady (isUsable) {
		if (!this.isEnabled) return;
		this._usable = isUsable && this._complete && this._utils.every(it => it.getLocalBrewLoadStatus()?.processing === "merged");
		if (!this._usable) {
			this._books = null;
			return this._set("failed", "catalog");
		}
		this._inputs = null;
		if (this._readError) return this._fail(this._readError);
		this._set("saving");
		this._pSaving = this._pSave().catch(e => this._fail(e));
	}

	async _pPublish (options) {
		// A book editor in another tab doesn't write this database's revision.
		const installed = await Promise.all(this._utils.map(async util => (await util._storage.pGet(util._STORAGE_KEY)) || []));
		const roots = await Promise.all(this._utils.map(util => util.pGetCustomUrl()));
		if (roots.some(Boolean) || this._installed !== (await pDigest(JSON.stringify(installed))).hash) {
			throw new DOMException("Installed books changed.", "InvalidStateError");
		}
		if (this._invalid) return;
		this._current = await this._store.pWrite({revision: this._current.revision, ...options});
	}

	async _pSave () {
		if (this._status.source === "network") {
			const {set, bodies} = await this._books.pManifest(this._config);
			if (this._invalid) return;
			await this._pPublish({active: set, bodies});
		} else if (this._status.source === "staged" || this._rejected) {
			await this._pPublish({active: this._current[this._status.source]});
		}
		if (this._invalid) return;
		this._books = null;
		this._status.revision = this._current.revision;
		this._status.files = this._current.active.entries.length;
		if (this._status.source === "network") return this._set("ready");
		if (this._rejected) return this._set("failed", "update");
		this._set("checking");
		setTimeout(() => this.pRetry({isBackground: true}), 0);
	}

	pRetry ({isBackground = false} = {}) {
		if (this._invalid) return Promise.resolve();
		if (this._pChecking) return this._pChecking;
		this._set("checking");
		this._pChecking = this._pCheck({isBackground})
			.catch(e => this._fail(e, this._books ? "storage" : this._usable ? "update" : "retry"))
			.finally(() => this._pChecking = null);
		return this._pChecking;
	}

	async _pCheck ({isBackground}) {
		await this._pSaving;
		if (this._invalid) return;
		if (!this._usable) {
			const probe = new PublicFiles({isRetry: true});
			const rows = await this._pBuild(probe, {isRetry: true});
			if (this._invalid) return;
			this._status.failedFile = probe.failedFile;
			this._status.failedSource = probe.failedSource;
			if (rows.some(row => row.error || row.entries.some(it => !it.brew))) return this._set("failed", "retry");
			// A successful recovery probe is not a verified Sheet catalog.
			return this._set("recovered", "reopen");
		}
		if (this._readError) return this._fail(this._readError);
		if (this._books) return this._pSave();
		const {active} = this._current;
		const books = this._refresh = new PublicFiles({previous: active, isRetry: !isBackground});
		const timeout = setTimeout(() => books.abort(), 60000);
		try {
			await books.pRefresh(this._graph);
		} finally {
			this._status.failedFile = books.failedFile;
			this._status.failedSource = books.failedSource;
			clearTimeout(timeout);
			books.abort();
			this._refresh = null;
		}
		const {set, bodies} = await books.pManifest(this._config);
		if (this._invalid) return;
		if (set.entries.length === active.entries.length && set.entries.every(it => active.entries.some(prev => it.url === prev.url && it.hash === prev.hash))) return this._set("ready");
		await this._pPublish({active, staged: set, bodies});
		if (this._invalid) return;
		this._status.revision = this._current.revision;
		this._set("staged");
	}

	async pClear () {
		this._invalid = true;
		this._refresh?.abort();
		try {
			this._current = await this._store.pWrite();
			this._books = this._graph = this._inputs = null;
			Object.assign(this._status, {revision: this._current.revision, files: 0, failedFile: null, failedSource: null});
			this._set("cleared");
		} catch (e) {
			this._invalid = false;
			this._fail(e);
		}
		return this.getStatus();
	}
}
