/** Browser side only. All timestamps are relative to the current document except the click handoff. */
export function installSiteProbe ({profile}) {
	const H = globalThis.__site = {
		tasks: [],
		events: [],
		phases: {},
		keys: [],
		shows: [],
		paint: async () => {
			const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
			await frame();
			await frame();
			return performance.now();
		},
	};
	performance.setResourceTimingBufferSize(2000);
	for (const type of ["longtask", "event"]) {
		if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
		new PerformanceObserver(list => {
			for (const {name, startTime, duration, processingStart, processingEnd} of list.getEntries()) {
				(type === "event" ? H.events : H.tasks).push({name, startTime, duration, processingStart, processingEnd});
			}
		}).observe({type, durationThreshold: 16});
	}
	window.addEventListener("pageshow", evt => H.shows.push({at: performance.now(), persisted: evt.persisted}));
	window.addEventListener("toolsLoaded", () => H.loaded = performance.now());
	window.addEventListener("click", evt => {
		if (!evt.isTrusted || !H.navigation) return;
		sessionStorage.setItem("perf-click", JSON.stringify({
			start: performance.timeOrigin + evt.timeStamp,
			queueMs: performance.now() - evt.timeStamp,
			href: evt.target.closest("a")?.getAttribute("href"),
		}));
		H.navigation = false;
	}, true);
	window.addEventListener("keydown", evt => {
		if (!evt.isTrusted || !evt.target.matches(".omni__input")) return;
		const key = {start: evt.timeStamp, queueMs: performance.now() - evt.timeStamp};
		H.keys.push(key);
		H.paint().then(end => key.feedbackMs = end - key.start);
	}, true);
	window.addEventListener("input", evt => {
		if (evt.isTrusted && evt.target.matches(".omni__input")) H.input = evt.timeStamp;
	}, true);

	function record (name, start) {
		const phase = H.phases[name] ??= {calls: 0, ms: 0, start};
		phase.calls++;
		phase.ms += performance.now() - start;
	}
	function trace (obj, method, name = method) {
		if (typeof obj?.[method] !== "function") return;
		const original = obj[method];
		obj[method] = function (...args) {
			const start = performance.now();
			const out = original.apply(this, args);
			if (out?.then) return out.finally(() => record(name, start));
			record(name, start);
			return out;
		};
	}
	if (profile) {
		const parse = JSON.parse;
		JSON.parse = function (text, ...args) {
			if (text?.length < 100000) return parse(text, ...args);
			const start = performance.now();
			try { return parse(text, ...args); } finally { record("largeParse", start); }
		};
		document.addEventListener("DOMContentLoaded", () => {
			for (const method of ["_pGetBrew_pGetLocalBrew_", "_pMergeBooks", "_pGetBrewProcessed_getMergedOutput", "pInit", "pGetBrewProcessed"]) trace(globalThis.BrewUtil2, method);
			for (const method of ["_addData", "handleFilterChange", "_pOnLoad_pPreDataLoad"]) trace(globalThis.dbg_page, method);
			if (location.pathname.endsWith("/items.html")) {
				for (const method of ["_dataSource", "_prereleaseDataSource", "_brewDataSource"]) trace(globalThis.dbg_page, method);
				for (const method of ["_createSpecificVariants", "_enhanceItems", "pGetSiteUnresolvedRefItemsFromPrereleaseBrew"]) trace(globalThis.Renderer.item, method);
			}
		});
	}
	H.watchSearch = () => {
		const backing = globalThis.OmnisearchBacking;
		if (profile) {
			for (const method of ["_pInit", "_pDoSearchLoad", "_addToIndex", "_pGetResults_pGetBaseResults", "pGetFilteredResults"]) trace(backing, method);
			trace(globalThis.Omnidexer, "decompressIndex");
			trace(globalThis.BrewUtil2, "pGetSearchIndex", "homebrewIndex");
			trace(globalThis.PrereleaseUtil, "pGetSearchIndex", "prereleaseIndex");
		}
		const original = backing.pGetResults;
		backing.pGetResults = async function (term) {
			const start = performance.now();
			const results = await original.call(this, term);
			H.search = {term, results, start, end: performance.now()};
			return results;
		};
		new MutationObserver(async () => {
			const search = H.search;
			if (!search || search.paint || !document.querySelector(".omni__output")?.getClientRects().length) return;
			search.paint = await H.paint();
		}).observe(document.querySelector(".omni__output"), {childList: true, subtree: true});
	};
}

export function readSearch () {
	const H = globalThis.__site;
	const {term, results, start, end, paint} = H.search;
	const rows = [...document.querySelectorAll(".omni__row-result .omni__lnk-name")];
	if (document.querySelector(".omni__input").value !== term || !H.keys.length || !(H.input <= start && start <= end && end <= paint)) throw new Error("Stale search or missing trusted input");
	if (rows.length !== Math.min(20, results.length) || rows.some((row, i) => {
		const {doc} = results[i];
		const href = doc.hx ? null : doc.c === globalThis.Parser.CAT_ID_PAGE ? doc.u : `${globalThis.Renderer.get().baseUrl}${globalThis.UrlUtil.categoryToPage(doc.c)}#${doc.uh || doc.u}`;
		return !row.getClientRects().length || row.textContent !== `${doc.cf}: ${doc.n}`
			|| row.getAttribute("href") !== href
			|| (row.dataset.vetSource && row.dataset.vetSource !== doc.s);
	})) throw new Error(`Wrong or hidden results for ${term}`);
	const page = document.querySelector(".omni__output .paginate-count")?.textContent;
	if (results.length > 20 && page !== `Page 1/${Math.ceil(results.length / 20)} (${results.length} results)`) throw new Error("Wrong pagination");
	if (!results.length && !document.querySelector(".omni__output").innerText.includes("No results found.")) throw new Error("Missing empty state");
	return {
		term,
		keys: H.keys,
		input: H.input,
		paint,
		responseMs: paint - H.input,
		firstKeyMs: paint - H.keys[0].start,
		lastKeyMs: paint - H.keys.at(-1).start,
		waitMs: start - H.input,
		queryMs: end - start,
		renderMs: paint - end,
		hrefs: rows.map(row => row.getAttribute("href")),
		identities: results.map(({doc, score}) => [doc.c, doc.u, doc.s, doc.n, !!doc.isRemote, score]),
	};
}

export function readDocument () {
	const {tasks, events, phases, shows} = globalThis.__site;
	const H = globalThis.__perfHarness;
	const [navigation] = performance.getEntriesByType("navigation");
	const resources = performance.getEntriesByType("resource").map(entry => ({
		url: new URL(entry.name).pathname,
		start: entry.startTime,
		end: entry.responseEnd,
		transfer: entry.transferSize,
		bytes: entry.decodedBodySize,
	}));
	return {
		tasks,
		events,
		phases,
		shows,
		resources,
		merged: Object.fromEntries(Object.entries(globalThis.BrewUtil2._cache_brewsProc).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])),
		cacheHits: resources.filter(it => it.transfer === 0 && it.bytes > 0).length,
		htmlMs: navigation.responseEnd,
		domMs: navigation.domContentLoadedEventEnd,
		loadMs: navigation.loadEventEnd,
		list: H && {readyMs: H.listReadyMs, toolsMs: H.toolsLoadedMs, phases: H.phases, rows: H.rowBuilderCalls, rowMs: H.rowBuilderMs, brew: H.brew, reach: H.reach},
	};
}
