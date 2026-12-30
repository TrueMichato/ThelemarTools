export const DEVICES = {
	desktop: {viewport: {width: 1440, height: 1000}, hasTouch: false},
	narrow: {viewport: {width: 390, height: 844}, hasTouch: true},
};

const feature = {name: "Path Sense", source: "B1P", className: "Wayfinder", classSource: "B1P", level: 1};
export const PACK = {
	_meta: {sources: [{json: "B1P", abbreviation: "B1P", full: "Readiness fixture"}]},
	class: [{name: "Wayfinder", source: "B1P", hd: {number: 1, faces: 8}, classFeatures: ["Path Sense|Wayfinder|B1P|1"]}],
	classFeature: [{...feature, entries: ["Remember a trail."]}],
};

// Only the indirect parent contains the feature text. These are synthetic CDP
// responses, not published files; keep the normal loader and its two lookups.
export const INDEXED_BOOK = "https://raw.githubusercontent.com/TheGiddyLimit/homebrew/refs/heads/master/class/perf-wayfinder.json";
export const PARENT_BOOK = "https://raw.githubusercontent.com/TheGiddyLimit/homebrew/master/class/perf-parent.json";
const source = {json: "B1Base", abbreviation: "B1Base", full: "Readiness parent"};
const parentRef = {...feature, name: "Trail Mark", source: source.json, classSource: source.json};
export const BOOK_RESPONSES = {
	[INDEXED_BOOK]: {
		_meta: {...PACK._meta, dependencies: {classFeature: [source.json]}},
		class: PACK.class,
		classFeature: [{...feature, _copy: parentRef}],
	},
	"https://raw.githubusercontent.com/TheGiddyLimit/unearthed-arcana/master/_generated/index-sources.json": {},
	"https://raw.githubusercontent.com/TheGiddyLimit/homebrew/master/_generated/index-sources.json": {[source.json]: "class/perf-parent.json"},
	[PARENT_BOOK]: {
		_meta: {sources: [source]},
		classFeature: [{...parentRef, entries: ["Follow the parent trail."]}],
	},
};

// HTTP fixtures, not page.route(): Playwright routing disables the browser HTTP cache.
export function localFixtures (pack) {
	return (req, res) => {
		const {pathname} = new URL(req.url, "http://localhost");
		if (pathname === "/perf-store") {
			res.setHeader("Content-Type", "text/html");
			return res.end("<!doctype html><title>Independent IndexedDB reader</title>");
		}
		if (!["/homebrew/index.json", "/homebrew/b1.json"].includes(pathname)) return res.emit("next");
		const index = pathname === "/homebrew/index.json";
		const interrupted = !index && pack === "interrupted";
		res.setHeader("Content-Type", "application/json");
		res.setHeader("Cache-Control", interrupted ? "no-store" : "public, max-age=600");
		if (interrupted) {
			res.statusCode = 503;
			return res.end("{}");
		}
		const entry = ["indexed", "retained", "missing-parent"].includes(pack) ? INDEXED_BOOK : "b1.json";
		res.end(JSON.stringify(index ? {toImport: [entry]} : PACK));
	};
}

export const TARGET = "perf-target";
export const OTHER = "perf-other";

export function casterRoster () {
	const actors = roster("simple");
	const actor = actors.at(-1);
	const wizard = {name: "Wizard", source: "PHB"};
	actor.classes = [{...wizard, level: 14}];
	actor.abilities = {...actor.abilities, int: 18};
	actor.hp = {current: 60, max: 84, temp: 0};
	actor.levelHistory = Array.from({length: 14}, (_, i) => ({
		class: wizard,
		level: i + 1,
		classLevel: i + 1,
		complete: false,
		choices: i ? {} : {
			skills: ["arcana", "history"],
			spellbookSpells: ["Magic Missile", "Shield", "Detect Magic", "Sleep", "Mage Armor", "Identify"].map(name => ({name, source: "PHB", level: 1})),
		},
	}));
	return actors;
}

export function roster (fixture) {
	if (fixture === "empty") return [];
	const fighter = {name: "Fighter", source: "PHB", level: 1};
	const simple = {
		name: "Test pilot",
		classes: [fighter],
		hp: {current: 11, max: 12, temp: 0},
		abilities: {str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8},
	};
	const wayfinder = {name: "Wayfinder", source: "B1P"};
	const complex = {
		classes: [{...fighter, level: 5}, {name: "Wizard", source: "PHB", level: 5}, {...wayfinder, level: 1}],
		levelHistory: [{level: 11, class: wayfinder, choices: {}, complete: false}],
		hp: {current: 63, max: 88, temp: 0},
		abilities: {...simple.abilities, int: 22},
		abilityScoreMaximums: {int: 22},
		skillAbilityOverrides: {athletics: "int"},
	};
	const rows = [{...simple, id: OTHER, _savedAt: 1}];
	if (fixture === "roster") {
		for (let i = 2; i < 100; ++i) rows.push({...simple, name: `Pilot ${i % 12}`, id: `perf-${i}`, _savedAt: i});
	}
	// The last option is deliberately indistinguishable by label, class and HP in the roster case.
	rows.push({...simple, ...(fixture === "complex" ? complex : {}), name: fixture === "roster" ? simple.name : "Test navigator", id: TARGET, _savedAt: 100});
	return rows;
}
