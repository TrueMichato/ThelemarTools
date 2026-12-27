// Journey Tracker page — Dawn: the start-of-day plan (pace, weather, rest stops, supplies, party, route) before the
// Morning.
import {R, PACE, PACE_PLAIN} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {e, ap, segName, setPace, setWeather, rollWeather, planWeather, openDrawer, openPop, setDawnRoute, addRest, removeRest, wx, party} from "./journeytracker-ui-core.js";
import {restLine} from "./journeytracker-ui-board.js";

const hpTone = (hp) => (hp.current / hp.max <= 0.5 ? "danger" : hp.current / hp.max < 0.8 ? "warning" : "good");

function card (id, title, sub, ...body) {
	return h("section", {class: "dawn__card", "aria-labelledby": `${id}-h`},
		h("h3", {class: "dawn__h", id: `${id}-h`}, title),
		sub ? h("p", {class: "dawn__sub"}, sub) : null,
		...body);
}

function paceCard () {
	const forced = wx(e.s.weather).paceRestrict;
	const w = wx(e.s.weather);
	const pace = e.cond(e.activeIndex()).pace;
	return card("dw-pace", "Pace for the day", "Pre-fills every segment. You can still change it for a single segment later.",
		h("div", {class: "segctl", role: "group", "aria-labelledby": "dw-pace-h"},
			h("div", {class: "segctl__btns"}, R.PACE_OPTIONS.map(p => h("button", {
				class: "segctl__btn",
				"aria-pressed": ap(pace === p.id),
				"data-fk": `dw-pace-${p.id}`,
				disabled: R.weatherPace(w, p.id) !== p.id,
				onclick: () => setPace(p.id)}, p.label)))),
		h("p", {class: "dawn__plain"}, PACE_PLAIN[pace]),
		forced || w.maxPace || w.speedSteps ? h("p", {class: "dawn__plain tone-text-warning"}, forced ? `${w.label} forces ${PACE[forced].label} pace.` : w.maxPace ? `${w.label} prevents Fast pace.` : `${w.label} reduces travel speed to ${PACE[e.speedPace(e.activeIndex())].label}.`) : null);
}

function weatherCard () {
	const w = wx(e.s.weather);
	const bits = R.weatherDetails(w);
	return card("dw-wx", "Today's weather", "Roll on the area's table, or pick what you rolled at the table.",
		h("div", {class: "dawn__row"},
			h("select", {class: "select", "data-fk": "dw-wx", "aria-labelledby": "dw-wx-h", onchange: (ev) => setWeather(ev.target.value)},
				Object.entries(e.weatherTypes()).map(([k, x]) => h("option", {value: k, selected: k === e.s.weather}, R.weatherLabel(x)))),
			h("button", {class: "btn", "data-fk": "dw-wx-roll", onclick: rollWeather}, "🎲 Roll weather")),
		h("p", {class: "dawn__plain"}, bits.length ? bits.join(" · ") : "No effect on checks or Risk."),
		laterWeather());
}

/** Weather planned for later segments: optional, folded away until the DM wants it. */
function laterWeather () {
	const first = e.s.segments.findIndex(sg => !sg.dropped);
	const later = e.s.segments.map((sg, j) => ({sg, j})).filter(({sg, j}) => j > first && !sg.dropped && sg.status === "upcoming");
	if (!later.length) return null;
	const planned = later.filter(({sg}) => sg.plannedWeather).length;
	const types = Object.entries(e.weatherTypes());
	return h("details", {class: "dawn__later", open: planned > 0 || null},
		h("summary", {"data-fk": "dw-later"}, "Weather changes later today", h("span", {class: "muted"}, planned ? ` · ${planned} planned` : "")),
		h("ul", {class: "dawn__laterlist"}, later.map(({sg, j}) => h("li", {},
			h("label", {for: `dw-wx-plan-${j}`}, segName(j)),
			h("select", {class: "select select--sm", id: `dw-wx-plan-${j}`, "data-fk": `dw-wx-plan-${j}`, onchange: (ev) => planWeather(j, ev.target.value)},
				h("option", {value: "", selected: !sg.plannedWeather}, "Same as before"),
				types.map(([k, x]) => h("option", {value: k, selected: k === sg.plannedWeather}, R.weatherLabel(x))))))));
}

export function restCard () {
	const segs = e.s.segments;
	const rl = restLine();
	const tp = e.travelPlan();
	const r = e.restInfo();
	const items = [];
	segs.forEach((sg, j) => {
		if (e.canAddRestAt(j)) {
			items.push(h("li", {class: "rplan__gap"},
				h("button", {class: "btn btn--sm btn--ghost", "data-fk": `dw-rest-${j}`, onclick: () => addRest(j)},
					"+ ", j === 0 ? "Extra morning hour" : `Pause before ${segName(j)}`)));
		}
		if (sg.kind === "rest") {
			items.push(h("li", {class: "rplan__seg rplan__seg--rest"},
				h("span", {}, h("span", {"aria-hidden": "true"}, "⛺ "), segName(j)),
				h("span", {class: "muted"}, "camp-style jobs · no Risk roll"),
				h("button", {class: "btn btn--icon btn--ghost btn--xs", "data-fk": `dw-rest-x-${j}`, "aria-label": `Remove ${segName(j)}`, onclick: () => removeRest(j)}, "✕")));
		} else {
			items.push(h("li", {class: `rplan__seg${sg.dropped ? " is-dropped" : ""}`},
				sg.dropped ? h("s", {}, segName(j)) : h("strong", {}, segName(j)),
				h("span", {class: "muted"}, sg.dropped ? "lost — no time left to travel" : `${PACE[e.cond(j).pace].label} · travel`)));
		}
	});
	items.push(h("li", {class: "rplan__seg rplan__seg--camp"}, h("strong", {}, "Camp"), h("span", {class: "muted"}, "night")));
	const warn = r.count % 3 === 2 && r.nextLoss;
	return card("dw-rest", "Rest stops", "A short pause: heroes take camp jobs (Cook, Pray, Tend…). No Risk roll — its Risk carries into the next roll. Every 3 stops cost one travel segment.",
		h("ol", {class: "rplan"}, items),
		h("p", {class: `dawn__plain${warn || r.lost ? " tone-text-warning" : ""}`, role: "status"},
			rl ? `${rl.text}. ` : "No rest stops planned. ",
			h("strong", {}, `~${tp.miles} miles today`), tp.lost ? ` (${tp.lost} fewer than without stops)` : " at the planned pace and weather"));
}

function suppliesCard () {
	return card("dw-sup", "Expedition stock", `Select an item to edit. Player inventories stay unchanged.${e.heatWeather() ? " Extreme Heat doubles water." : ""}`,
		h("table", {class: "dtable"},
			h("thead", {}, h("tr", {}, h("th", {scope: "col"}, "Item"), h("th", {scope: "col"}, "Today"), h("th", {scope: "col"}, "Have"), h("th", {scope: "col"}, "After"))),
			h("tbody", {}, e.s.supplies.items.map(it => {
				const need = e.dailyNeed(it); const after = it.count - need;
				const tone = after < 0 ? "danger" : e.daysLeft(it) <= 2 ? "warning" : "good";
				return h("tr", {},
					h("th", {scope: "row"}, h("button", {class: "linkish", "data-fk": `dw-sup-${it.id}`, "aria-haspopup": "dialog", "aria-label": `Edit ${it.name}: ${it.count} in stock, ${need} needed${after < 0 ? `, short ${-after}` : ""}`, onclick: () => openPop("supply", `dw-sup-${it.id}`, {id: it.id})}, it.name)),
					h("td", {class: "num"}, `−${need}`),
					h("td", {class: "num"}, it.count),
					h("td", {}, h("span", {class: `chip tone-${tone}`}, after < 0 ? `short ${-after}` : `${after} left`)));
			}))));
}

/* Read-only HP, exhaustion and conditions from the Party Tracker roster; a manual party has none of these. */
function partyCard () {
	const synced = party.status().source === "roster";
	return card("dw-party", "Party status", synced ? "Live in this browser. Read-only, from the Party Tracker." : "Manual party. Edit heroes in Setup.",
		h("table", {class: "dtable"},
			h("thead", {}, h("tr", {}, h("th", {scope: "col"}, "Hero"), h("th", {scope: "col"}, "HP"), h("th", {scope: "col"}, "Status"))),
			h("tbody", {}, e.players.map(p => {
				const st = p.status || {};
				const hp = st.hp?.max ? st.hp : null;
				return h("tr", {},
					h("th", {scope: "row"}, h("span", {class: "token__disc token__disc--sm", "aria-hidden": "true"}, p.initials), " ", p.short,
						synced && p.importStatus === "estimated" ? h("span", {class: "chip tone-warning"}, "Estimated") : null),
					h("td", {}, hp ? h("span", {class: `chip tone-${hpTone(hp)}`}, h("span", {class: "num"}, `${hp.current} / ${hp.max}${hp.temp ? ` +${hp.temp}` : ""}`)) : h("span", {class: "muted"}, "—")),
					h("td", {},
						st.exhaustion ? h("span", {class: "chip tone-warning"}, `Exhaustion ${st.exhaustion}`) : null,
						st.conditions?.map(c => h("span", {class: "chip tone-danger"}, c)),
						!st.exhaustion && !st.conditions?.length ? h("span", {class: "muted"}, "—") : null));
			}))));
}

function routeCard () {
	return card("dw-route", "Route for today", null,
		h("div", {class: "dawn__row"},
			h("label", {class: "sr-only", for: "dw-route-in"}, "Where the party is heading today"),
			h("input", {class: "input dawn__route",
				id: "dw-route-in",
				"data-fk": "dawn-route",
				value: e.dawn.route || "",
				placeholder: "e.g. The old toll road to the ford",
				onchange: (ev) => setDawnRoute(ev.target.value.trim()),
				onkeydown: (ev) => { if (ev.key === "Enter") ev.target.blur(); }})),
		h("p", {class: "dawn__plain"}, "Area: ", h("button", {class: "linkish", "data-fk": "dw-area", "aria-haspopup": "dialog", onclick: () => openDrawer("setup", "dw-area")}, e.s.area.name || "Set the area"), ` · base DC ${e.s.area.baseDc}`));
}

function yesterdayReminder (openTimelineDay) {
	const {day, timeline} = e.s;
	if (!openTimelineDay || day <= 1 || !Array.isArray(timeline)) return null;
	const yesterday = timeline.findLast(d => d?.day === day - 1);
	const locations = e.archivedEncounterLocations?.(yesterday);
	if (!locations?.length) return null;
	return h("p", {class: "dawn__plain tl__locations", role: "note"},
		h("strong", {}, `${locations.length} ${locations.length === 1 ? "encounter" : "encounters"} left unfinished yesterday:`),
		` ${locations.join("; ")}. `,
		h("button", {class: "linkish",
			"data-fk": "dw-yesterday",
			"aria-haspopup": "dialog",
			onclick: ev => openTimelineDay(yesterday.day, ev.currentTarget.dataset.fk)}, "View yesterday"));
}

export function renderDawn (narrow, openTimelineDay) {
	const plan = h("div", {class: "dawn__col"}, routeCard(), paceCard(), weatherCard());
	const checks = h("div", {class: "dawn__col"}, suppliesCard(), partyCard());
	return h("section", {class: "dawn", "aria-labelledby": "dawn-title"},
		h("h2", {class: narrow ? "sr-only" : "dawn__title display", id: "dawn-title"}, `Dawn · Day ${e.s.day}`),
		yesterdayReminder(openTimelineDay),
		h("div", {class: "dawn__grid"}, narrow ? [checks, plan] : [plan, h("div", {class: "dawn__col"}, restCard()), checks]));
}
