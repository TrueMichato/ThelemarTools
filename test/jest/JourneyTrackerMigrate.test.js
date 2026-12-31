import "../../js/parser.js";
import "../../js/utils.js";
import {JourneyEngine, STATE_VERSION, createJourneyState} from "../../js/journeytracker/journeytracker-engine.js";
import {
	DMSCREEN_JOURNEY_PANEL_TYPE,
	IMPORTED_RISK_LABEL,
	adoptManualPlayers,
	extractDmScreenJourneys,
	migrateJourney,
	planImport,
	planManualImport,
	reconcileImportedRisk,
} from "../../js/journeytracker/journeytracker-migrate.js";

/* Fixtures are literals in this file, so every array is created in the test realm. */

const P1 = {id: "p1", name: "Ann", isFromPartyTracker: false};
const P2 = {id: "p2", name: "Bo", isFromPartyTracker: false};

/** A minimal old panel state (total roll mode, two manual players, one segment). */
const oldState = (over = {}) => ({
	tab: 0,
	riskModifier: 0,
	travelPace: "normal",
	rollMode: "total",
	players: [{...P1}, {...P2}],
	area: {areaName: "", baseDc: 10, numSegments: 3, segmentNames: ["Morning", "Midday", "Afternoon"], riskRanges: {mild: {min: 1, max: 4}, moderate: {min: 5, max: 10}, intense: {min: 11, max: 12}}},
	journey: {segments: [{activities: {}, activityGroupRm: {}, stealthSlots: [], riskRoll: null, riskRollTotal: null, riskRollOverride: null, rmAtRoll: 0, encounterResolved: false}]},
	...over,
});

const engineFor = (migrated, players = null) => new JourneyEngine({
	state: migrated.state,
	players: players || migrated.players.map(p => ({id: p.id, name: p.name, short: p.name})),
});

const carryEntry = (state) => state.rmManual.find(m => m.label === IMPORTED_RISK_LABEL);

/* ---------- extractDmScreenJourneys ---------- */

describe("extractDmScreenJourneys", () => {
	const jtA = {timeline: {journeyName: "Road to Waterdeep"}};
	const jtB = {area: {areaName: "Misty Vale"}};
	const jtC = {riskModifier: 2};
	const jtD = {riskModifier: 5};
	const board = () => ({
		mv: 1,
		w: 5,
		h: 3,
		sla: "1",
		sls: {
			1: {
				n: "Session 4",
				ps: [
					{x: 0, y: 0, w: 1, h: 1, t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtA},
					{x: 1, y: 0, w: 1, h: 1, t: 0},
					{x: 2, y: 0, w: 1, h: 1, t: 10, s: {}, a: [{t: 10, s: {}}, {t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtB, r: "Vale trip"}], b: 0},
				],
				ex: [{x: 0, y: 1, w: 1, h: 1, t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtC}],
			},
			2: {ps: [{x: 0, y: 0, w: 1, h: 1, t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtD}], ex: []},
		},
	});

	it("finds journeys in every slot: whole panels, tabs and exiled panels", () => {
		const out = extractDmScreenJourneys(board());
		expect(out.map(j => j.sourcePath)).toEqual(["sls/1/ps/0", "sls/1/ps/2/a/1", "sls/1/ex/0", "sls/2/ps/0"]);
		expect(out.map(j => j.exiled)).toEqual([false, false, true, false]);
		expect(out[0].label).toBe("Session 4 · panel 1 — Road to Waterdeep");
		expect(out[1].label).toBe("Session 4 · panel 3 (tab 2) — Misty Vale");
		expect(out[2].label).toBe("Session 4 · exiled panel 1");
		expect(out[3].label).toBe("Save slot 2 · panel 1");
		expect(out[3].slotLabel).toBe("Save slot 2");
	});

	it("returns the stored state itself and never changes the save", () => {
		const save = board();
		const before = JSON.stringify(save);
		const out = extractDmScreenJourneys(save);
		expect(out[0].rawState).toBe(save.sls[1].ps[0].s);
		out.forEach(j => migrateJourney(j.rawState));
		expect(JSON.stringify(save)).toBe(before);
	});

	it("reads a tabbed panel's tabs only (its top-level copy of the active tab is not a second journey)", () => {
		const save = {sls: {1: {ps: [{x: 0, y: 0, t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtA, a: [{t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtA}, {t: 0}], b: 0}]}}};
		expect(extractDmScreenJourneys(save).map(j => j.sourcePath)).toEqual(["sls/1/ps/0/a/0"]);
	});

	it("reads a legacy save without save slots (top-level ps/ex)", () => {
		const legacy = {w: 5, h: 3, ps: [{x: 0, y: 0, t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtA}], ex: [{t: DMSCREEN_JOURNEY_PANEL_TYPE, s: jtC}]};
		const out = extractDmScreenJourneys(legacy);
		expect(out.map(j => j.sourcePath)).toEqual(["ps/0", "ex/0"]);
		expect(out[0].label).toBe("panel 1 — Road to Waterdeep");
	});

	it("accepts the save as JSON text", () => {
		expect(extractDmScreenJourneys(JSON.stringify(board()))).toHaveLength(4);
	});

	it("returns nothing for empty, missing or unreadable saves", () => {
		expect(extractDmScreenJourneys(null)).toEqual([]);
		expect(extractDmScreenJourneys(undefined)).toEqual([]);
		expect(extractDmScreenJourneys("{not json")).toEqual([]);
		expect(extractDmScreenJourneys({mv: 1, sla: "1", sls: {1: {ps: [], ex: []}}})).toEqual([]);
		expect(extractDmScreenJourneys({sls: {1: null, 2: {ps: [null, "x", {t: 0}]}}})).toEqual([]);
	});
});

/* ---------- migrateJourney: basics ---------- */

describe("migrateJourney — basics", () => {
	it("returns a valid engine v1 state that the engine loads as-is", () => {
		const m = migrateJourney(oldState());
		expect(m.state.v).toBe(STATE_VERSION);
		const fresh = createJourneyState();
		expect(Object.keys(m.state).sort()).toEqual(Object.keys(fresh).sort());
		const e = engineFor(m);
		expect(e.s.segments).toHaveLength(3);
		expect(e.rmNow()).toBe(0);
	});

	it("never mutates its input", () => {
		const raw = oldState({riskModifier: 3, journey: {segments: [{activities: {p1: {activity: "navigate", rollResult: "12"}, _bantering_p1: [{}]}, stealthSlots: [{playerId: "gone"}]}]}});
		const before = JSON.stringify(raw);
		migrateJourney(raw);
		expect(JSON.stringify(raw)).toBe(before);
	});

	it.each([
		["null", null],
		["undefined", undefined],
		["empty object", {}],
	])("gives a fresh, empty journey for %s", (_, raw) => {
		const m = migrateJourney(raw);
		expect(m.isEmpty).toBe(true);
		expect(m.state.v).toBe(STATE_VERSION);
		expect(m.state.phase).toBe("dawn");
	});

	it.each([
		["a string", "garbage"],
		["a number", 42],
		["an array", [1, 2]],
	])("survives a corrupt panel state (%s) with a note", (_, raw) => {
		const m = migrateJourney(raw);
		expect(m.isEmpty).toBe(true);
		expect(m.state.v).toBe(STATE_VERSION);
		expect(m.notes.join(" ")).toMatch(/could not be read/);
	});

	it("survives corrupt sections inside an otherwise readable state", () => {
		const m = migrateJourney({riskModifier: "x", players: "nope", area: [], journey: {segments: {0: 1}}, camp: 7, weather: null, supplies: {items: "?"}, timeline: {days: [null, 3]}, log: {}});
		expect(m.state.v).toBe(STATE_VERSION);
		expect(() => engineFor(m).rmNow()).not.toThrow();
	});

	it("names the journey after the old timeline name, else the area, else a default", () => {
		expect(migrateJourney(oldState({timeline: {journeyName: "Road"}})).name).toBe("Road");
		expect(migrateJourney(oldState({area: {areaName: "Misty Vale"}})).name).toBe("Misty Vale journey");
		expect(migrateJourney(oldState()).name).toBe("Imported journey");
	});

	it("splits the roster into all players and manual players", () => {
		const m = migrateJourney(oldState({players: [{id: "pt1", name: "Cy", isFromPartyTracker: true}, {...P1}, {...P1}]}));
		expect(m.players).toEqual([{id: "pt1", name: "Cy", fromPartyTracker: true}, {id: "p1", name: "Ann", fromPartyTracker: false}]);
		expect(m.manualPlayers).toEqual([{id: "p1", name: "Ann", fromPartyTracker: false}]);
	});
});

/* ---------- migrateJourney: area, weather, pace, timeline ---------- */

describe("migrateJourney — area, weather and days", () => {
	it("maps the area, keeping only the segments the old panel showed", () => {
		const m = migrateJourney(oldState({area: {areaName: "Vale", baseDc: 13, numSegments: 2, segmentNames: ["Dawn", "Dusk", "Night"], riskRanges: {mild: {min: 2, max: 5}, moderate: {min: 6, max: 9}, intense: {min: 10, max: 12}}}}));
		expect(m.state.area).toMatchObject({name: "Vale", baseDc: 13, segmentNames: ["Dawn", "Dusk"]});
		expect(m.state.area.riskRanges).toEqual({mild: {min: 2, max: 5}, moderate: {min: 6, max: 9}, intense: {min: 10, max: 99}});
		expect(m.state.segments.map(s => s.name)).toEqual(["Dawn", "Dusk"]);
	});

	it("pads missing segment names", () => {
		const m = migrateJourney(oldState({area: {numSegments: 4, segmentNames: ["A"]}}));
		expect(m.state.area.segmentNames).toEqual(["A", "Segment 2", "Segment 3", "Segment 4"]);
	});

	it("matches the area's weather table to a preset", () => {
		const desert = [{weatherKey: "extremeHeat", weight: 3}, {weatherKey: "clear", weight: 4}, {weatherKey: "overcast", weight: 1}, {weatherKey: "wind", weight: 2}];
		const area = migrateJourney(oldState({area: {weatherTable: desert}})).state.area;
		expect(area.weatherTablePreset).toBe("desert");
		expect(area.weatherTable).toBeUndefined();
	});

	it("keeps a custom weather table as the area's own rows, with custom keys remapped and the closest preset", () => {
		const m = migrateJourney(oldState({
			area: {weatherTable: [{weatherKey: "snow", weight: 6}, {weatherKey: "blizzard", weight: 30}, {weatherKey: "custom_ash1", weight: 2}, {weatherKey: "custom_gone", weight: 1}]},
			weather: {current: "clear", customTypes: [{key: "custom_ash1", label: "Ashfall", icon: "🌋", dcMod: 2, rmMod: 1, paceRestrict: "slow", effects: ["Disadvantage on Perception"]}]},
		}));
		expect(m.state.area.weatherTable).toEqual([{weatherKey: "snow", weight: 6}, {weatherKey: "blizzard", weight: 30}, {weatherKey: "custom-ash1", weight: 2}]);
		expect(m.state.area.weatherTablePreset).toBe("arctic");
		expect(m.unmapped.filter(u => u.key === "customWeatherTable").map(u => u.label)).toEqual(["1 row of the area's weather table"]);
		const e = engineFor(m);
		expect(e.weatherTable()).toEqual(m.state.area.weatherTable);
	});

	it("carries custom weather types over as the journey's own weather", () => {
		const m = migrateJourney(oldState({travelPace: "slow",
			weather: {current: "custom_acid",
				customTypes: [
					{key: "custom_acid", label: "Acid Rain", icon: "🧪", dcMod: 10, rmMod: 8, paceRestrict: "slow", effects: ["1d4 acid per hour", " "]},
					{key: "custom_ash", label: "", icon: "", dcMod: -5, rmMod: -5, paceRestrict: null, effects: []},
				]}}));
		expect(m.state.pace).toBe("slow");
		expect(m.state.weather).toBe("custom-acid");
		expect(m.state.customWeather).toEqual([
			{key: "custom-acid", label: "Acid Rain", icon: "🧪", dcMod: 10, rmMod: 5, paceRestrict: "slow", effects: ["1d4 acid per hour"], custom: true},
			{key: "custom-ash", label: "Custom weather", icon: "\u2753", dcMod: -5, rmMod: -5, paceRestrict: null, effects: [], custom: true},
		]);
		expect(m.unmapped.filter(u => u.key === "customWeatherType")).toEqual([]);
		expect(m.notes.join(" ")).toMatch(/capped to the new limits .* Acid Rain/);
		const e = engineFor(m);
		expect(e.wx("custom-acid").label).toBe("Acid Rain");
		const plain = engineFor(migrateJourney(oldState({travelPace: "slow"})));
		expect(e.dc(0, "navigate").dc).toBe(plain.dc(0, "navigate").dc + 10);
		expect(migrateJourney(oldState({weather: {current: "fog"}})).state.weather).toBe("fog");
	});

	it("shows weather whose custom type is missing from the save as Clear, and lists it", () => {
		const m = migrateJourney(oldState({weather: {current: "custom_gone", customTypes: []}}));
		expect(m.state.weather).toBe("clear");
		expect(m.unmapped.filter(u => u.key === "customWeatherType").map(u => u.label)).toEqual(["Weather “custom_gone”"]);
	});

	it("freezes finished segments under their per-segment weather and plans the weather of later ones", () => {
		const m = migrateJourney(oldState({
			players: [{...P1}, {...P2}],
			weather: {current: "clear", perSegment: true, segmentWeather: ["rain", "fog", "custom_x"], customTypes: [{key: "custom_x", label: "Ash"}]},
			area: {numSegments: 4, segmentNames: ["A", "B", "C", "D"]},
			journey: {segments: [{riskRoll: 3, rmAtRoll: 0}, {riskRoll: 4, rmAtRoll: 0}, {}, {}]},
		}));
		expect(m.state.cursor).toBe(1);
		expect(m.state.segments[0]).toMatchObject({status: "resolved", cond: {pace: "normal", weather: "rain"}});
		expect(m.state.segments[1].status).toBe("active");
		expect(m.state.weather).toBe("fog");
		expect(m.state.segments[2].plannedWeather).toBe("custom-x");
		/* Segment D had no weather of its own: the old panel used today's (clear) weather for it. */
		expect(m.state.segments[3].plannedWeather).toBe("clear");
		expect(m.unmapped.map(u => u.key)).not.toContain("perSegmentWeather");
		const e = engineFor(m);
		e.goTo(2);
		expect(e.s.weather).toBe("custom-x");
	});

	it("at dawn, the first segment's weather is today's and later segments are planned only where it changes", () => {
		const m = migrateJourney(oldState({
			riskModifier: 0,
			timeline: {journeyName: "Road"},
			weather: {current: "clear", perSegment: true, segmentWeather: ["rain", "rain", "snow"]},
		}));
		expect(m.state.phase).toBe("dawn");
		expect(m.state.weather).toBe("rain");
		expect(m.state.segments.map(sg => sg.plannedWeather ?? null)).toEqual([null, null, "snow"]);
	});

	it("carries finished days into the timeline and sets the current day", () => {
		const m = migrateJourney(oldState({
			supplies: {items: [{id: "r", name: "Rations", count: 4, dailyBurn: 2, unit: "days", isDefault: true}, {id: "ar", name: "Arrows", count: 9, dailyBurn: 1, unit: ""}]},
			timeline: {journeyName: "Road",
				startDate: "1 Mirtul",
				currentDayIndex: 2,
				days: [
					{dayNumber: 1, weather: "rain", pace: "slow", riskRollResults: [{segment: "Morning", total: 12, range: "intense"}, {segment: "Camp", total: 3, range: "mild"}], rmEnd: 2, suppliesConsumed: {Rations: 2, Arrows: 1}, suppliesGained: {}, notes: "Ambush"},
					{dayNumber: 2, weather: "clear", pace: "normal", riskRollResults: [], rmEnd: 0, suppliesConsumed: {}, suppliesGained: {Rations: 3}},
				]},
		}));
		expect(m.state.day).toBe(3);
		expect(m.dayCount).toBe(3);
		expect(m.state.startDate).toBe("1 Mirtul");
		expect(m.state.timeline[0]).toEqual({
			day: 1,
			date: "",
			note: "Ambush",
			segments: [{name: "Morning", pace: "slow", weather: "rain", range: "intense", total: 12}, {name: "Camp", pace: "slow", weather: "rain", range: "mild", total: 3}],
			camp: null,
			rmEnd: 2,
			used: {rations: 2, ar: 1},
			encounters: 1,
			unresolved: [],
		});
		expect(m.unmapped.map(u => u.key)).toContain("suppliesGained");
		const md = engineFor(m).timelineMarkdown();
		expect(md).toMatch(/Incomplete history.*saved summary/);
		expect(md).toContain("Intense (12)");
	});

	it("reverses the log to newest-first and marks the import", () => {
		const m = migrateJourney(oldState({log: [{timestamp: Date.UTC(2024, 0, 2), type: "rm", message: "first"}, {timestamp: "bad", type: "x", message: "second"}]}));
		expect(m.state.log.map(e => e.text)).toEqual(["Imported from the DM Screen Journey Tracker", "second", "first"]);
		expect(m.state.log[2].t).toBe("DM Screen · 2024-01-02");
		expect(m.state.log[1].t).toBe("DM Screen");
	});
});

/* ---------- migrateJourney: supplies ---------- */

describe("migrateJourney — supplies", () => {
	it("maps party-sized Rations/Water to per-person items and others to a flat daily use", () => {
		const m = migrateJourney(oldState({supplies: {autoDeplete: false,
			items: [
				{id: "a", name: "Rations", count: 10, dailyBurn: 2, unit: "days", isDefault: true},
				{id: "b", name: "Water", count: 8, dailyBurn: 2, unit: "gallons", isDefault: true},
				{id: "c", name: "Torches", count: 5, dailyBurn: 1, unit: "", isDefault: true},
				{id: "d", name: "Arrows", count: 20, dailyBurn: 3, unit: "", isDefault: false},
				{id: "e", name: "Rations", count: 2, dailyBurn: 0, unit: "days", isDefault: false},
			]}}));
		expect(m.state.supplies.autoDeplete).toBe(false);
		expect(m.state.supplies.items).toEqual([
			{id: "rations", name: "Rations", count: 10, unit: "days", perPerson: 1},
			{id: "water", name: "Water", count: 8, unit: "gallons", perPerson: 1, heatDoubles: true},
			{id: "torches", name: "Torches", count: 5, unit: "", flat: 1},
			{id: "d", name: "Arrows", count: 20, unit: "", flat: 3},
			{id: "e", name: "Rations", count: 2, unit: "days", flat: 0},
		]);
	});

	it("keeps a DM-set Rations burn (auto-sync turned off) as a flat daily use", () => {
		const m = migrateJourney(oldState({supplies: {items: [{id: "a", name: "Rations", count: 10, dailyBurn: 5, unit: "days", isDefault: true, _autoBurn: false}]}}));
		expect(m.state.supplies.items[0]).toEqual({id: "rations", name: "Rations", count: 10, unit: "days", flat: 5});
	});
});

/* ---------- migrateJourney: activities, rolls, camp ---------- */

describe("migrateJourney — activities and rolls", () => {
	it("reads legacy single-object activity slots, keeps skill, terrain and custom names", () => {
		const m = migrateJourney(oldState({journey: {segments: [{activities: {
			p1: {activity: "track", rollResult: "17", skillChoice: "survival", trackTerrain: "hard"},
			p2: [{activity: "custom", customName: "Sing", rollResult: ""}, {activity: "", rollResult: "9"}],
		}}]}}));
		const seg = m.state.segments[0];
		expect(seg.slots.p1).toEqual([{activity: "track", skill: "survival", mode: "typed", d20: null, dice: null, total: 17, nat: null, terrain: "hard", customName: ""}]);
		expect(seg.slots.p2).toEqual([expect.objectContaining({activity: "custom", customName: "Sing", total: null, mode: null})]);
	});

	it("turns a crit override in total mode into a natural 20 or 1", () => {
		const m = migrateJourney(oldState({journey: {segments: [{activities: {
			p1: [{activity: "navigate", rollResult: "14", _critOverride: "critSuccess"}],
			p2: [{activity: "scout", rollResult: "4", _critOverride: "critFail"}],
		}}]}}));
		expect(m.state.segments[0].slots.p1[0].nat).toBe(20);
		expect(m.state.segments[0].slots.p2[0].nat).toBe(1);
	});

	it("only a literal true is a Banter tick; old save-bug arrays are listed", () => {
		const m = migrateJourney(oldState({journey: {segments: [{activities: {
			p1: [{activity: "navigate"}], _bantering_p1: true, _bantering_p2: [{}],
		}}]}}));
		expect(m.state.segments[0].banter).toEqual({p1: true});
		expect(m.unmapped.map(u => u.key)).toContain("banterFlag");
	});

	it("drops activities the new tracker does not know, with a note", () => {
		const m = migrateJourney(oldState({journey: {segments: [{activities: {p1: [{activity: "teleport", rollResult: "10"}]}}]}}));
		expect(m.state.segments[0].slots).toEqual({});
		expect(m.unmapped.find(u => u.key === "unknownActivity").label).toMatch(/teleport/);
	});

	it("raw d20 rolls: manual players keep the d20 as the total; synced heroes get their bonus from opts.players", () => {
		const raw = oldState({rollMode: "raw",
			players: [{...P1}, {id: "pt", name: "Cy", isFromPartyTracker: true}],
			journey: {segments: [{activities: {p1: [{activity: "navigate", rollResult: "12"}], pt: [{activity: "navigate", rollResult: "20"}]}}]}});
		const roster = [{id: "pt", name: "Cy", short: "Cy", overrides: {skillBonuses: {survival: 5}}}];
		const m = migrateJourney(raw, {players: roster});
		expect(m.state.segments[0].slots.p1[0]).toMatchObject({d20: 12, total: 12, nat: null});
		expect(m.state.segments[0].slots.pt[0]).toMatchObject({d20: 20, total: 25, nat: 20});
		expect(m.unmapped.map(u => u.key)).not.toContain("rawRollWithoutBonus");

		const noRoster = migrateJourney(raw);
		expect(noRoster.state.segments[0].slots.pt[0]).toMatchObject({d20: 20, total: null, mode: null});
		expect(noRoster.unmapped.map(u => u.key)).toContain("rawRollWithoutBonus");
	});

	it("maps party stealth rolls (slow pace) to the engine's sneak tally", () => {
		const m = migrateJourney(oldState({travelPace: "slow", riskModifier: -1, journey: {segments: [{stealthSlots: [{playerId: "p1", rollResult: "14"}, {playerId: "p2", rollResult: "3"}]}]}}));
		expect(m.state.segments[0].stealth).toEqual({on: true, rolls: {p1: 14, p2: 3}});
		const e = engineFor(m);
		expect(e.ledger().some(l => /Party stealth/.test(l.label) && l.value === -1)).toBe(true);
		expect(carryEntry(m.state)).toBeUndefined();
	});

	it("maps a segment Risk roll; a typed override wins", () => {
		const m = migrateJourney(oldState({riskModifier: 2, journey: {segments: [{riskRoll: 5, riskRollTotal: 7, riskRollOverride: 11, rmAtRoll: 2, encounterResolved: true}]}}));
		expect(m.state.segments[0].risk).toEqual({d12: 5, rm: 2, total: 11, range: "intense", by: "typed"});
		expect(m.state.segments[0].encounterResolved).toBe(true);
	});

	it("drops segments beyond the area's count, with a note", () => {
		const m = migrateJourney(oldState({area: {numSegments: 1}, journey: {segments: [{}, {riskRoll: 4}]}}));
		expect(m.state.segments).toHaveLength(1);
		expect(m.unmapped.map(u => u.key)).toContain("extraSegments");
	});
});

describe("migrateJourney — camp", () => {
	const campState = (camp, over = {}) => oldState({journey: {segments: [{riskRoll: 2, rmAtRoll: 0}, {riskRoll: 3, rmAtRoll: 0}, {riskRoll: 4, rmAtRoll: 0}]}, camp, ...over});

	it("maps site, fire keeper, guards and camp jobs; opens on the camp phase", () => {
		const m = migrateJourney(campState({
			campfireActive: true,
			siteDescription: "A dry cave",
			activities: {
				p1: [{activity: "campfire", rollResult: "13"}, {activity: "cook", rollResult: "11"}],
				p2: [{activity: "guard", rollResult: "15"}],
			},
			guardSlots: [{playerId: "p1", rollResult: ""}],
			riskRoll: 6,
			riskRollTotal: 6,
			rmAtRoll: 0,
			encounterResolved: false,
		}));
		const c = m.state.camp;
		expect(m.state.phase).toBe("camp");
		expect(m.state.segments.every(s => s.status === "resolved" && s.cond)).toBe(true);
		expect(c).toMatchObject({status: "active", campfire: true, site: "A dry cave", guards: ["p2", "p1"]});
		expect(c.fire).toEqual({by: "p1", roll: {mode: "typed", d20: null, dice: null, total: 13, nat: null}, none: false});
		expect(c.guardRolls).toEqual({p2: {mode: "typed", d20: null, dice: null, total: 15, nat: null}});
		expect(c.slots).toEqual({p1: [expect.objectContaining({activity: "cook", total: 11})]});
		expect(c.risk).toMatchObject({d12: 6, total: 6, range: "moderate", shiftDie: 2, shift: 0});
		expect(c.nightAt).toBe(1);
	});

	it("an empty old camp gives the engine's empty camp (was _makeEmptyCamp, Bug 3 J3)", () => {
		const m = migrateJourney(oldState({camp: {campfireActive: false, siteDescription: "", activities: {}, activityGroupRm: {}, guardSlots: [], riskRoll: null, riskRollTotal: null, riskRollOverride: null, rmAtRoll: 0, encounterResolved: false}}));
		expect(m.state.camp).toEqual(createJourneyState().camp);
		expect(m.state.phase).toBe("dawn");
	});
});

/* ---------- migrateJourney: Risk carry-over (old reconciliation cases) ---------- */

describe("migrateJourney — Risk matches the old panel (old _reconcileRm cases)", () => {
	it("does not invent a modifier from an overridden total or zero out recorded entries if the day total is absent", () => {
		const m = migrateJourney(oldState({
			riskModifier: undefined,
			journey: {segments: [
				{riskRoll: 5, riskRollOverride: 12, activities: {p1: {activity: "entertain", _rmAlwaysApplied: 1}}},
				{activities: {p1: {activity: "map"}}},
			]},
		}));
		const e = engineFor(m);
		expect(e.seg(0).risk).toMatchObject({d12: 5, rm: null, total: 12, range: "intense"});
		expect(e.rmBefore(1)).toBe(1);
		expect(e.rmNow()).toBe(1);
		expect(carryEntry(m.state)).toBeUndefined();
	});

	it("retains earlier DM evidence, not current bonuses, including through manual adoption and Risk reconciliation", () => {
		const raw = oldState({
			players: [{...P1}, {...P2, isFromPartyTracker: true}],
			rollMode: "raw",
			travelPace: "slow",
			riskModifier: 4,
			journey: {segments: [{
				activities: {p1: [{activity: "navigate", rollResult: 13}], p2: [{activity: "scout", rollResult: 9}], gone: [{activity: "map", rollResult: 15}]},
				stealthSlots: [{playerId: "p1", rollResult: 12}, {playerId: "p2", rollResult: 11}],
				activityGroupRm: {scout: -1},
				stealthGroupRm: -2,
				riskRoll: 12,
				riskRollTotal: 9,
				rmAtRoll: -3,
			}, {activities: {p2: [{activity: "navigate", rollResult: 9}]}}]},
		});
		const players = [{id: "p2", name: "New name", overrides: {skillBonuses: {perception: 8, survival: 5, stealth: 9}}}];
		const m = migrateJourney(raw, {players});
		const {state} = adoptManualPlayers(m.state, m.players, [{id: "other", name: "Ann"}]);
		reconcileImportedRisk(state, 4, players);
		const e = new JourneyEngine({state, players});
		expect(e.slots(0, "p2")[0]).toMatchObject({d20: 9, total: null});
		expect(e.slots(0, "gone")[0]).toMatchObject({d20: 15, total: null});
		expect(e.slots(1, "p2")[0]).toMatchObject({d20: 9, total: 14});
		expect(e.seg(0).stealth.rolls).toEqual({other: 12});
		expect(e.seg(0).stealth.d20s).toEqual({p2: 11});
		expect(e.jobsAt(0).map(j => [j.pid, j.who])).toEqual([["other", "Ann"], ["p2", "Bo"], ["gone", "gone"]]);
		expect(e.segmentEntries(0).filter(x => x.kind === "roll").map(x => x.value)).toEqual([-1, -2]);
		expect(e.rmBefore(1)).toBe(-3);
		expect(e.rmNow()).toBe(4);
		expect(m.notes.join(" ")).toMatch(/incomplete history/i);
		e.setPlayers([]);
		expect(e.rmBefore(1)).toBe(-3);
		expect(e.seg(0).risk.total).toBe(9);
	});

	/* The old panel stored riskModifier after reconciling every group once. Each case below is the
	 * saved state the old reconciliation produced; the import must read the same Risk. */
	const hideTracks = (r1, r2, over = {}) => oldState({
		travelPace: "slow",
		journey: {segments: [{activities: {
			p1: [{activity: "hideTracks", rollResult: `${r1}`, skillChoice: null, _critOverride: null}],
			p2: [{activity: "hideTracks", rollResult: `${r2}`, skillChoice: null, _critOverride: null}],
		},
		activityGroupRm: {}}]},
		...over,
	});

	it("a two-player group success counts once (−1, J1), with no carry-over entry", () => {
		const m = migrateJourney(hideTracks(15, 5, {riskModifier: -1}));
		const e = engineFor(m);
		expect(e.rmNow()).toBe(-1);
		expect(e.ledger().filter(l => l.kind === "roll")).toEqual([expect.objectContaining({value: -1})]);
		expect(carryEntry(m.state)).toBeUndefined();
	});

	it("a group where everyone fails is a crit fail (+1)", () => {
		const m = migrateJourney(hideTracks(3, 4, {riskModifier: 1}));
		expect(engineFor(m).rmNow()).toBe(1);
		expect(carryEntry(m.state)).toBeUndefined();
	});

	it("a cleared activity contributes nothing", () => {
		const raw = hideTracks(15, 5, {riskModifier: 0});
		raw.journey.segments[0].activities.p1[0].activity = "";
		raw.journey.segments[0].activities.p2[0].activity = "";
		const m = migrateJourney(raw);
		expect(m.state.segments[0].slots).toEqual({});
		expect(engineFor(m).rmNow()).toBe(0);
	});

	it("keeps a DM-set absolute Risk (99) via one labelled ledger entry", () => {
		const m = migrateJourney(hideTracks(15, 5, {riskModifier: 99}));
		const e = engineFor(m);
		expect(e.rmNow()).toBe(99);
		expect(carryEntry(m.state)).toMatchObject({at: "seg:0", value: 100, kind: "manual"});
		expect(m.riskModifier).toBe(99);
	});

	it("Scout crits counted per unique player on the old panel (−2) still read −2", () => {
		const m = migrateJourney(oldState({riskModifier: -2,
			journey: {segments: [{activities: {
				p1: [{activity: "scout", rollResult: "15", _critOverride: null}, {activity: "scout", rollResult: "16", _critOverride: null}],
				p2: [{activity: "scout", rollResult: "17", _critOverride: null}],
			}}]}}));
		expect(engineFor(m).rmNow()).toBe(-2);
	});

	it("Risk in camp is carried at the camp step", () => {
		const m = migrateJourney(oldState({riskModifier: 3, camp: {siteDescription: "Hill"}}));
		expect(m.state.phase).toBe("camp");
		expect(engineFor(m).rmNow()).toBe(3);
		expect(carryEntry(m.state).at).toBe("camp");
	});

	it("Risk with no activity at all opens on the first segment, not Dawn (Dawn shows no Risk)", () => {
		const m = migrateJourney(oldState({riskModifier: 4}));
		expect(m.state.phase).toBe("journey");
		expect(engineFor(m).rmNow()).toBe(4);
	});

	it("prunes a departed player's activity and stealth slots (was _migrateRmBookkeeping)", () => {
		const m = migrateJourney(oldState({players: [{...P1}],
			journey: {segments: [{
				activities: {
					p1: [{activity: "forage", rollResult: "", skillChoice: null, _rmAlwaysApplied: 0}],
					pGONE: [{activity: "entertain", rollResult: "", skillChoice: null, _rmAlwaysApplied: 1}],
				},
				stealthSlots: [{playerId: "p1"}, {playerId: "pGONE"}],
			}]}}));
		const seg = m.state.segments[0];
		expect(Object.keys(seg.slots)).toEqual(["p1"]);
		expect(seg.stealth).toEqual({on: true, rolls: {}});
		expect(m.notes.join(" ")).toMatch(/Dropped 2 assignments/);
	});
});

/* ---------- Players and Risk on the page ---------- */

describe("adoptManualPlayers", () => {
	const camped = () => migrateJourney(oldState({
		players: [{...P1}, {...P2}, {id: "pt", name: "Cara", isFromPartyTracker: true}],
		journey: {segments: [{activities: {p2: [{activity: "navigate", rollResult: "12"}]}, stealthSlots: [{playerId: "p2", rollResult: "9"}]}]},
		camp: {campfireActive: true, siteDescription: "Hill", activities: {p2: [{activity: "campfire", rollResult: "13"}, {activity: "cook", rollResult: "11"}]}, guardSlots: [{playerId: "p2", rollResult: "14"}]},
	}));
	const mine = () => [{id: "m1", name: "Ann", level: 3, journeyActions: 2, skillBonuses: {}}, {id: "m9", name: "bo", level: 5, journeyActions: 2, skillBonuses: {}}];

	it("matches by id, then by name, and moves a name match's assignments to the manual hero", () => {
		const m = camped();
		const before = JSON.stringify(m.state);
		const {state, manual, added} = adoptManualPlayers(m.state, m.players, [{id: "p1", name: "Someone", level: 2, journeyActions: 2, skillBonuses: {}}, mine()[1]]);
		expect(JSON.stringify(m.state)).toBe(before);
		expect(manual.map(r => r.id)).toEqual(["p1", "m9", "pt"]);
		expect(added).toEqual(["Cara"]);
		expect(manual[2]).toEqual({id: "pt", name: "Cara", level: 1, journeyActions: 1, skillBonuses: {}});
		expect(Object.keys(state.segments[0].slots)).toEqual(["m9"]);
		expect(Object.keys(state.segments[0].stealth.rolls)).toEqual(["m9"]);
		expect(state.camp.fire.by).toBe("m9");
		expect(state.camp.guards).toEqual(["m9"]);
		expect(Object.keys(state.camp.guardRolls)).toEqual(["m9"]);
		expect(Object.keys(state.camp.slots)).toEqual(["m9"]);
	});

	it("appends to an edited party, and replaces the untouched default party", () => {
		const m = camped();
		expect(adoptManualPlayers(m.state, m.players, [mine()[0]]).manual.map(r => r.name)).toEqual(["Ann", "Bo", "Cara"]);
		const def = adoptManualPlayers(m.state, m.players, [{id: "m1", name: "Hero 1"}], {isDefault: true});
		expect(def.manual.map(r => r.id)).toEqual(["p1", "p2", "pt"]);
		expect(def.added).toEqual(["Ann", "Bo", "Cara"]);
	});

	it("previews only new names by source, preserving existing stats and matching later assignments", () => {
		const manual = [mine()[0]];
		const a = {journey: migrateJourney(oldState())};
		const b = {journey: camped()};
		const {rows, nextManual} = planManualImport([a, b], manual);
		expect(rows.map(r => r.added)).toEqual([["Bo"], ["Cara"]]);
		expect(nextManual).toEqual([mine()[0], expect.objectContaining({id: "p2"}), expect.objectContaining({id: "pt"})]);
		expect(rows[1].state.camp.fire.by).toBe("p2");
		expect(manual).toEqual([mine()[0]]);
		expect(planManualImport([a], nextManual).nextManual).toBeNull();
		expect(planManualImport([{journey: migrateJourney({riskModifier: 1})}], manual, {replaceExamples: true}).nextManual).toBeNull();
	});
});

describe("reconcileImportedRisk", () => {
	const hide = () => oldState({travelPace: "slow",
		riskModifier: 99,
		journey: {segments: [{activities: {
			p1: [{activity: "hideTracks", rollResult: "15"}],
			p2: [{activity: "hideTracks", rollResult: "5"}],
		}}]}});

	it("replaces the carry-over entry rather than adding another, so Risk reads the given value", () => {
		const m = migrateJourney(hide());
		reconcileImportedRisk(m.state, 5, engineFor(m).players);
		reconcileImportedRisk(m.state, 5, engineFor(m).players);
		expect(m.state.rmManual.filter(r => r.id === "import-dmscreen")).toEqual([expect.objectContaining({value: 6, label: IMPORTED_RISK_LABEL})]);
		expect(engineFor(m).rmNow()).toBe(5);
	});

	it("drops the entry when the rolls alone explain the Risk", () => {
		const m = migrateJourney(hide());
		reconcileImportedRisk(m.state, -1, engineFor(m).players);
		expect(carryEntry(m.state)).toBeUndefined();
		expect(engineFor(m).rmNow()).toBe(-1);
	});

	it("follows the players: assignments of heroes the page doesn't have stop counting", () => {
		const m = migrateJourney(hide());
		const onlyBo = [{id: "p2", name: "Bo", short: "Bo"}];
		reconcileImportedRisk(m.state, 99, onlyBo);
		expect(engineFor(m, onlyBo).rmNow()).toBe(99);
	});
});

/* ---------- planImport ---------- */

describe("planImport", () => {
	const ref = (sourcePath, rawState) => ({sourcePath, label: sourcePath, slotLabel: "Save slot 1", rawState});

	it("nothing to import: no journeys, or only unused panels", () => {
		expect(planImport([])).toEqual({mode: "none", items: []});
		expect(planImport(null)).toEqual({mode: "none", items: []});
		const unused = oldState({players: [{id: "pt", name: "Cy", isFromPartyTracker: true}]});
		expect(planImport([ref("a", {}), ref("b", unused)]).mode).toBe("none");
	});

	it("one used journey still requires review", () => {
		const plan = planImport([ref("a", oldState({riskModifier: 2, timeline: {journeyName: "Road", currentDayIndex: 1}})), ref("b", {})]);
		expect(plan.mode).toBe("picker");
		expect(plan.items).toHaveLength(1);
		expect(plan.items[0]).toMatchObject({sourcePath: "a", name: "Road", dayCount: 2, slotLabel: "Save slot 1"});
		expect(plan.items[0].journey.state.v).toBe(STATE_VERSION);
	});

	it("qualifies namesakes by slot and panel without splitting user text on dashes", () => {
		const slot = () => ({n: "West — winter", ps: [{t: 23, s: oldState({timeline: {journeyName: "Vale"}})}]});
		const plan = planImport(extractDmScreenJourneys({sls: {1: slot(), 2: slot()}}));
		expect(plan.items.map(it => it.location)).toEqual(["West — winter (slot 1) · panel 1", "West — winter (slot 2) · panel 1"]);
	});

	it("several journeys show a picker, in save order", () => {
		const plan = planImport([ref("a", oldState({riskModifier: 1})), ref("b", oldState({area: {areaName: "Vale"}}))]);
		expect(plan.mode).toBe("picker");
		expect(plan.items.map(i => i.sourcePath)).toEqual(["a", "b"]);
	});

	it("works end to end on a DM Screen save", () => {
		const save = {sls: {1: {ps: [{t: DMSCREEN_JOURNEY_PANEL_TYPE, s: oldState({riskModifier: 3})}], ex: [{t: DMSCREEN_JOURNEY_PANEL_TYPE, s: {}}]}}};
		const plan = planImport(extractDmScreenJourneys(save));
		expect(plan.mode).toBe("picker");
		expect(engineFor(plan.items[0].journey).rmNow()).toBe(3);
	});
});
