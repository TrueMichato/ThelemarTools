import {isDeepStrictEqual} from "node:util";
import {BOOK_RESPONSES, OTHER, PARENT_BOOK, TARGET} from "./sheet-fixtures.mjs";

// Stage A local catalog contract. Rebaseline deliberately on data changes, not on a faster partial load.
export const CATALOGS = {
	_classes: 30,
	_subclasses: 330,
	_classFeatures: 677,
	_subclassFeatures: 1499,
	_races: 340,
	_backgrounds: 171,
	_featsData: 305,
	_spellsData: 969,
	_itemsData: 6810,
	_optionalFeaturesData: 221,
	_itemMaterialsData: 128,
	_draconicResonancesData: 18,
};

// Full public mirror used by the sequence workload (not the small B1P fixture).
export const PUBLIC_CATALOGS = {
	_classes: 50,
	_subclasses: 886,
	_classFeatures: 1178,
	_subclassFeatures: 3310,
	_races: 500,
	_backgrounds: 223,
	_featsData: 390,
	_spellsData: 1386,
	_itemsData: 14584,
	_optionalFeaturesData: 1451,
	_itemMaterialsData: 128,
	_draconicResonancesData: 18,
};

export function indexedBookErrors (run) {
	const errors = [];
	if (run.pack === "missing-parent") {
		const denied = run.books.filter(row => !row.ok);
		if (!denied.length || denied.some(row => row.key !== PARENT_BOOK) || run.books.some(row => row.ok && row.key === PARENT_BOOK)
			|| !Object.keys(BOOK_RESPONSES).every(key => key === PARENT_BOOK || run.books.some(row => row.ok && row.key === key))) errors.push("Expected only the indirect parent to fail");
		if (!run.blocked || !run.notice || run.bookStatus?.source !== "network" || run.bookStatus.phase !== "failed" || run.bookStatus.reason !== "catalog"
			|| run.bookStatus.files !== 0 || run.bookStatus.failedSource !== "B1Base") errors.push("Missing parent did not protect the character");
		return errors;
	}
	if (!run.parentVerified) errors.push("Missing the inherited feature text");
	if (run.cache === "cold" && !Object.keys(BOOK_RESPONSES).every(key => run.books.some(row => row.ok && row.key === key))) errors.push("Incomplete public primer");
	if (run.pack === "retained" && (run.books.some(row => row.ok) || !["active", "staged"].includes(run.bookStatus?.source))) errors.push("No verified local book reuse");
	if (run.bookStatus?.phase === "failed" && !(run.pack === "retained" && run.notice && run.bookStatus.reason === "update" && run.books.length)) errors.push("Unexpected book cache failure or missing notice");
	return errors;
}

export function probeErrors (run) {
	const errors = [];
	const interrupted = run.pack === "interrupted";
	const missingParent = run.pack === "missing-parent";
	const expected = {...CATALOGS};
	if (!interrupted && !missingParent) {
		expected._classes++;
		expected._classFeatures++;
	}
	if (!isDeepStrictEqual(run.catalogs, expected)) errors.push("Incomplete or changed Sheet catalogs");
	if (run.brew?.processing !== (missingParent ? "failed" : "merged") || (run.pack !== "retained" && run.notice !== (interrupted || missingParent))
		|| !isDeepStrictEqual(run.brew?.loaded, interrupted ? [] : ["B1P"])
		|| !isDeepStrictEqual(run.brew?.failed, interrupted ? ["b1.json"] : [])) errors.push("Unexpected local pack or fallback state");
	if (run.narrowLayout !== (run.device === "narrow")) errors.push("Wrong layout");
	if (!run.longTasksSupported || run.overflow || !run.toolsLoadedMs) errors.push("Missing lifecycle or observer coverage");
	if (!run.modules.paths.includes("/js/charactersheet/charactersheet.js") || !run.network.bytesDecoded) errors.push("Incomplete resource coverage");
	if (run.cache === "primed" ? !run.modules.cacheHits : run.modules.cacheHits) errors.push("Unexpected module cache state");
	if (run.foreignRequests !== 1 + (run.books?.length || 0) || run.fontStubs !== 1) errors.push("Unexpected remote request or missing font substitution");
	if (run.books) errors.push(...indexedBookErrors(run));
	const required = ["pInit", "_pLoadData", "_pLoadCharacters", "_pReadCharacterRoster", "largeJsonParse", "_pGetBrewProcessed_", "_renderCharacter", "_renderAbilityScores", "_renderHp"];
	if (run.path !== "start") required.push("_pLoadCharacter_");
	if (!run.blocked && run.path !== "start") required.push("loadFromJson", "_reconcileClassFeatures");
	for (const name of required) if (!run.phases[name]?.calls) errors.push(`Unreached phase: ${name}`);
	if (["start", "resume", "switch"].includes(run.path) && !(run.actionMs > 0 && run.actionMs <= (run.blocked ? run.blockedMs : run.inputMs))) errors.push("Missing trusted start/selection event");
	if (["resume", "switch"].includes(run.path) && (!run.actionPhases._pLoadCharacter_?.calls || (!run.blocked && !run.actionPhases._renderCharacter?.calls))) errors.push("Missing activation after selection");
	if (run.path === "auto" && run.actionMs != null) errors.push("Automatic reopen required manual selection");
	if (run.blocked) {
		if (run.acceptedMs != null || run.durableMs != null || !run.blockedMs || !run.originalPreserved) errors.push("Unsafe missing-class fallback");
	} else if (!run.inputMs || !(run.acceptedMs >= run.inputMs) || !(run.durableMs >= run.acceptedMs) || !run.outcomeVerified) {
		errors.push("Missing accepted and durable HP edit");
	}
	return errors;
}

export function verifyRoster (saved, initial, id, hp, fixture) {
	const target = saved.find(row => row.id === id);
	if (!target || target.hp[hp.field] !== hp.value) return false;
	if (saved.length !== (initial.length || 1) || new Set(saved.map(it => it.id)).size !== saved.length) return false;
	if (initial.some(row => {
		const actual = saved.find(it => it.id === row.id);
		return !actual || actual.hp.temp !== row.hp.temp || actual.hp.current !== (row.id === id ? hp.value : row.hp.current);
	})) return false;
	if (fixture === "complex" && (target.abilityScoreMaximums?.int !== 22 || target.skillAbilityOverrides?.athletics !== "int"
		|| !target.features?.some(it => it.classSource === "B1P" && it.name === "Path Sense"))) return false;
	return true;
}

export function stats (values) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	const n = sorted.length;
	if (!n) return null;
	return {n, median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2, p75: sorted[Math.ceil(n * 0.75) - 1]};
}

export function noiseRule (values) {
	if (values.length < 3 || !values.every(Number.isFinite)) return null;
	const {median} = stats(values);
	const mad = stats(values.map(value => Math.abs(value - median))).median;
	const noiseMs = Math.max(0.05 * median, 1.4826 * mad);
	return {
		noiseMs,
		minimumImprovementMs: Math.max(100, 0.1 * median, 2 * noiseMs),
		repeat: Math.max(...values) - Math.min(...values) > 0.2 * median,
	};
}

export function summarize (runs) {
	const valid = runs.filter(run => !run.errors.length);
	const sample = fn => stats(valid.map(fn));
	const actionLatency = it => it.actionMs != null && it.acceptedMs != null ? it.acceptedMs - it.actionMs : null;
	const summary = {
		n: runs.length,
		failures: runs.length - valid.length,
		noise: valid.length === runs.length ? noiseRule(valid.map(it => it.path === "switch" ? actionLatency(it) : it.acceptedMs)) : null,
		startMs: sample(it => it.startMs),
		acceptedMs: sample(it => it.acceptedMs),
		actionToAcceptedMs: sample(actionLatency),
		durableMs: sample(it => it.durableMs),
		acceptToDurableMs: sample(it => it.durableMs != null && it.acceptedMs != null ? it.durableMs - it.acceptedMs : null),
		blockedMs: sample(it => it.blockedMs),
		actionToBlockedMs: sample(it => it.actionMs != null && it.blockedMs != null ? it.blockedMs - it.actionMs : null),
		longTaskMs: sample(it => it.longTasks.reduce((sum, t) => sum + t.duration, 0)),
		maxLongTaskMs: sample(it => Math.max(0, ...it.longTasks.map(t => t.duration))),
		actionLongTaskMs: sample(it => it.actionMs == null ? null : it.longTasks.filter(t => t.startTime + t.duration > it.actionMs).reduce((sum, t) => sum + t.duration, 0)),
		phases: Object.fromEntries(Object.keys(valid[0]?.phases ?? {}).map(key => [key, sample(it => it.phases[key]?.ms)])),
		actionPhases: Object.fromEntries(Object.keys(valid[0]?.actionPhases ?? {}).map(key => [key, sample(it => it.actionPhases[key]?.ms)])),
		network: Object.fromEntries(Object.keys(valid[0]?.network ?? {}).map(key => [key, sample(it => it.network[key])])),
		moduleRequests: sample(it => it.modules.requests),
	};
	return summary;
}

export function controlErrors ({reference, wrong, delay}, delayMs) {
	const errors = [];
	if (reference.errors.length || delay.errors.length) errors.push("Reference or delayed run failed correctness");
	if (wrong.controlHits !== 1 || wrong.actualId !== OTHER || wrong.errors.length !== 1
		|| wrong.errors[0] !== `Wrong character: expected ${TARGET}, got ${OTHER}` || wrong.acceptedMs != null) errors.push("Wrong-target control did not trip the identity gate");
	const activation = delay.phases._pLoadCharacter_;
	if (delay.controlHits !== 1 || !(activation?.ms >= delayMs - 5)
		|| !(delay.toolsLoadedMs <= delay.actionMs && delay.actionMs <= activation.firstStart && activation.lastEnd <= delay.acceptedMs)
		|| !(delay.acceptedMs - reference.acceptedMs >= delayMs * 0.75)
		|| !((delay.acceptedMs - delay.actionMs) - (reference.acceptedMs - reference.actionMs) >= delayMs * 0.75)) errors.push("Required-path delay not reflected in readiness");
	return errors;
}
