/** Serialized into a fresh document before any site scripts run. */
export function installSheetProbe ({control, target, other, delayMs}) {
	const H = globalThis.__sheetPerf = {
		phases: {},
		actionPhases: {},
		longTasks: [],
		toolsLoadedMs: null,
		actionMs: null,
		inputMs: null,
		acceptedMs: null,
		controlHits: 0,
		overflow: false,
	};
	performance.setResourceTimingBufferSize(4096);
	performance.addEventListener("resourcetimingbufferfull", () => H.overflow = true);
	new PerformanceObserver(list => {
		for (const {startTime, duration} of list.getEntries()) H.longTasks.push({startTime, duration});
	}).observe({type: "longtask", buffered: true});
	H.longTasksSupported = PerformanceObserver.supportedEntryTypes.includes("longtask");
	window.addEventListener("toolsLoaded", () => H.toolsLoadedMs = performance.now(), {once: true});

	function record (name, start) {
		const end = performance.now();
		for (const phases of H.actionMs != null && start >= H.actionMs ? [H.phases, H.actionPhases] : [H.phases]) {
			const phase = phases[name] ??= {calls: 0, ms: 0, firstStart: start};
			phase.calls++;
			phase.ms += end - start;
			phase.lastEnd = end;
		}
	}
	const parse = JSON.parse;
	JSON.parse = function (text, ...rest) {
		if (typeof text !== "string" || text.length < 1024) return parse(text, ...rest);
		const start = performance.now();
		try { return parse(text, ...rest); } finally { record("largeJsonParse", start); }
	};

	function instrument (globalName, methods) {
		Object.defineProperty(globalThis, globalName, {
			configurable: true,
			set (value) {
				Object.defineProperty(globalThis, globalName, {value, configurable: true, writable: true, enumerable: true});
				const obj = value.prototype ?? value;
				for (const method of methods) {
					const original = obj[method];
					if (typeof original !== "function") continue;
					obj[method] = function (...args) {
						const start = performance.now();
						const end = () => record(method, start);
						let result;
						// Alter only the actual activation call, never the URL, fixture, clock or checks.
						if (method === "_pLoadCharacter_" && ["wrong", "delay"].includes(control) && args[0].charId === target) {
							H.controlHits++;
							if (control === "wrong") args[0] = {...args[0], charId: other};
							if (control === "delay") {
								result = new Promise(resolve => setTimeout(resolve, delayMs)).then(() => original.apply(this, args));
							}
						}
						result ??= original.apply(this, args);
						if (result?.then) return result.finally(end);
						end();
						return result;
					};
				}
			},
		});
	}
	instrument("CharacterSheetPage", ["pInit", "_pLoadData", "_pLoadCharacters", "_pReadCharacterRoster", "_pLoadCharacter_", "_reconcileClassFeatures", "_renderCharacter", "_renderAbilityScores", "_renderHp"]);
	instrument("CharacterSheetState", ["loadFromJson"]);
	instrument("BrewUtil2", ["_pGetBrewProcessed_", "_pMergeBooks"]);
	// Both utilities await the same preparation before Sheet.pInit. Measure the
	// underlying operation once, not the sum of its callers' waits.
	window.addEventListener("load", () => {
		const books = globalThis.BrewUtil2?._publicBooks;
		const prepare = books?._pPrepare;
		if (!prepare) return;
		books._pPrepare = function (...args) {
			const start = performance.now();
			return prepare.apply(this, args).finally(() => record("prepareBooks", start));
		};
	}, {once: true});

	window.addEventListener("click", event => {
		if (event.isTrusted && event.target.closest("[data-mobile-first-run-action]")) H.actionMs = performance.now();
	}, true);
	window.addEventListener("change", event => {
		if (event.isTrusted && event.target.id === "charsheet-sel-character") H.actionMs = performance.now();
	}, true);
	const hp = event => event.isTrusted && ["charsheet-ipt-hp-current", "charsheet-ipt-hp-temp"].includes(event.target.id);
	window.addEventListener("input", event => {
		if (hp(event)) H.inputMs = performance.now();
	}, true);
	// Bubble after the product's change handler. The typed value alone isn't acceptance.
	window.addEventListener("change", event => {
		if (!hp(event)) return;
		const sheet = globalThis.charSheet;
		const temp = event.target.id.endsWith("temp");
		const value = temp ? sheet._state.getTempHp() : sheet._state.getCurrentHp();
		const display = document.querySelector(`[data-charsheet-combat-hp-${temp ? "temp" : "current"}]`);
		if (H.inputMs == null || H.editId !== sheet._currentCharacterId || H.editId !== sheet._state.getId()
			|| value !== H.expectedHp || event.target.valueAsNumber !== value
			|| display?.textContent !== (temp ? `+${value} temp` : String(value))) return;
		H.acceptedMs = performance.now();
	});
}

/** Run in the independent reader document, before reload can trigger recovery. */
export async function readSavedHp ({id, hp}) {
	const deadline = performance.now() + 5000;
	do {
		const saved = await localforage.getItem("charsheet-characters");
		if (localforage.driver() !== localforage.INDEXEDDB) throw new Error("IndexedDB unavailable");
		if (saved?.find(row => row.id === id)?.hp[hp.field] === hp.value) return {saved, observedAt: performance.timeOrigin + performance.now()};
		await new Promise(resolve => setTimeout(resolve, 10));
	} while (performance.now() < deadline);
	throw new Error("HP edit absent from canonical IndexedDB");
}

export function collectSheetProbe () {
	const {editId, ...probe} = globalThis.__sheetPerf;
	const sheet = globalThis.charSheet;
	const status = globalThis.BrewUtil2?.getLocalBrewLoadStatus();
	const classic = new Set([...document.scripts].filter(script => script.type !== "module").map(script => script.src));
	const entries = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")];
	const local = entries.filter(entry => new URL(entry.name).origin === location.origin);
	const modules = local.filter(entry => entry.initiatorType === "script" && !classic.has(entry.name));
	const network = resources => ({
		requests: resources.length,
		bytesTransferred: resources.reduce((sum, it) => sum + it.transferSize, 0),
		bytesDecoded: resources.reduce((sum, it) => sum + it.decodedBodySize, 0),
		cacheHits: resources.filter(it => it.transferSize === 0 && it.decodedBodySize > 0).length,
	});
	return {
		...probe,
		narrowLayout: document.body.classList.contains("is-charsheet-mobile"),
		network: network(local),
		actionNetwork: probe.actionMs == null ? null : network(local.filter(it => it.startTime >= probe.actionMs)),
		modules: {...network(modules), paths: modules.map(it => new URL(it.name).pathname).sort()},
		foreignRequests: entries.length - local.length,
		brew: status && {processing: status.processing, loaded: status.loaded.flatMap(it => it.sources), failed: status.failed.map(it => it.filename)},
		notice: !!document.querySelector("[aria-label=\"Book loading\"]")?.getClientRects().length,
		catalogs: Object.fromEntries([
			"_classes", "_subclasses", "_classFeatures", "_subclassFeatures", "_races", "_backgrounds", "_featsData",
			"_spellsData", "_itemsData", "_optionalFeaturesData", "_itemMaterialsData", "_draconicResonancesData",
		].map(key => [key, sheet?.[key]?.length ?? null])),
	};
}
