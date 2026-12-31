// Journey Tracker page — header, rail, beat strip ("flow bar"), the board (stations, camp setup, night bar, stealth)
// and supplies.
import {R, ACT_ICON, SKILL_LABEL, OUTCOME, RANGE, PACE, PACE_PLAIN, signed, stealthHistoryIssue} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {openCorrection} from "./journeytracker-ui-correction.js";
import {e, ui, toast, schedule, ap, fmt, bonusStr, dcls, ord, segName, status, boardIdx, editable, condText, stationIds, actName, pname,
	camp, ACT_GIST, riskGist, GUARD_STAKES, idleTokens, actionLabel, assignedCount, blockReason, stationEntries, callsFor, callModel, liveCalls, pendingOf,
	beatLabels, beatsFor, beatOf, setBeat, nextStep, place, toggleSel, placeSel, carry, carrySource, chooseFire, undecideFire, setCookNoFireA, toggleGuardA, moveGuardTo, openSpot, rollAllHere, rollAllKind,
	startStealth, skipStealth, doNext, doUndo, showStep, setPace, setWeather, rollWeather, getPalette, openDrawer, openPop, closePop,
	outcomeRows, actAlways, canBanter, addRest, removeRest, nextWatchA, wx, weatherAt, pl, heroAt, heroesAt, stealthHeroes, isDay, party, PALETTES,
	assistInfo, setPrimaryA, setAssistDcA, toggleFireHelperA, joinWatchA} from "./journeytracker-ui-core.js";

/** The page's board root (the template's <main id="jt-app">). Read lazily: modules load before the DOM is final. */
export const appEl = () => document.getElementById("jt-app");

/* Semantic scale for Risk ranges: Quiet reads safe, Mild a light caution, Moderate amber, Intense danger. */
export const rtone = (k) => ({empty: "safe", mild: "mild", moderate: "warning", intense: "danger"})[k] || "neutral";
export const riskChip = (r, extra = "") => h("span", {class: `chip tone-${rtone(r.range)}`},
	h("span", {"aria-hidden": "true"}, RANGE[r.range].icon), ` ${RANGE[r.range].label} ${r.total}${extra}`);
export const disc = (p, size = "") => h("span", {class: `token__disc${size ? ` token__disc--${size}` : ""}`, "aria-hidden": "true"}, p.initials);

/* ---------- drag & drop ---------- */
function dragStart (ev, payload) {
	if (!e.canEdit()) { ev.preventDefault(); return; }
	ev.dataTransfer.setData("text/plain", payload);
	ev.dataTransfer.effectAllowed = "move";
	ui.sel = null;
	appEl().classList.add("is-dragging");
	document.querySelectorAll(".token.is-selected").forEach(el => el.classList.remove("is-selected"));
}
function dragEnd () { appEl().classList.remove("is-dragging"); document.querySelectorAll(".is-over").forEach(el => el.classList.remove("is-over")); }
function dropZone (accept, onDrop) {
	return {
		ondragover: (ev) => { if (!accept()) return; ev.preventDefault(); ev.currentTarget.classList.add("is-over"); },
		ondragleave: (ev) => { if (!ev.currentTarget.contains(ev.relatedTarget)) ev.currentTarget.classList.remove("is-over"); },
		ondrop: (ev) => {
			ev.preventDefault(); ev.stopPropagation();
			if (!e.canEdit() || !appEl().classList.contains("is-dragging")) return;
			ev.currentTarget.classList.remove("is-over");
			dragEnd();
			onDrop(ev.dataTransfer.getData("text/plain"));
		},
	};
}

/* ================================ HEADER ================================ */
export function renderHeader (narrow) {
	const s = e.s;
	const day = isDay();
	const ps = party.status();
	const choice = party.choice();
	const live = ps.source === "roster" && !choice?.pending;
	const label = choice?.paused ? "Party paused" : `${live ? "Live party" : ps.source === "roster" ? "Last known party" : "Manual party"} · ${ps.count}`;
	return h("header", {class: "top"},
		h("div", {class: "top__id"},
			h("h1", {class: "display top__title"},
				h("button", {class: "top__journey",
					"data-fk": "journey-btn",
					"aria-haspopup": "dialog",
					"aria-expanded": ap(ui.pop?.type === "journeys"),
					title: "Switch, rename or export journeys",
					onclick: () => (ui.pop?.type === "journeys" ? closePop() : openPop("journeys", "journey-btn"))},
				h("span", {class: "top__journey-name"}, s.journeyName || "Untitled journey"), h("span", {class: "top__caret", "aria-hidden": "true"}, "▾"))),
			h("p", {class: "top__meta"}, h("strong", {}, `Day ${s.day}`), s.dateLabel && s.dateLabel !== `Day ${s.day}` ? ` · ${s.dateLabel}` : "", " · ",
				choice?.paused ? segName(e.activeIndex()) : h("button", {class: "linkish", "data-fk": "open-area", "aria-haspopup": "dialog", title: "Area, weather and party setup", onclick: () => openDrawer("setup", "open-area")}, s.area.name || "Set the area"))),
		narrow || choice?.paused ? null : renderConditions(),
		h("div", {class: "top__tools"},
			h("button", {class: `btn btn--ghost sync${live ? "" : " sync--manual"}`, "data-fk": "sync-btn", "aria-haspopup": "dialog", "aria-expanded": ap(ui.pop?.type === "sync"), onclick: () => (ui.pop?.type === "sync" ? closePop() : openPop("sync", "sync-btn"))},
				h("span", {class: "sync__dot", "aria-hidden": "true"}, "●"), label),
			choice?.paused ? null : h("button", {class: "btn btn--ghost", "data-fk": "open-setup", "aria-haspopup": "dialog", onclick: () => openDrawer("setup", "open-setup")}, "Setup"),
			h("button", {class: "btn btn--ghost", "data-fk": "open-timeline", "aria-haspopup": "dialog", onclick: () => openDrawer("timeline", "open-timeline")}, "Timeline"),
			h("button", {class: "btn btn--ghost", "data-fk": "undo-btn", disabled: choice?.paused || !e.canUndo(), "aria-label": e.canUndo() ? `Undo: ${e.undoLabel()}` : "Nothing to undo", title: e.canUndo() ? `Undo: ${e.undoLabel()}` : "Nothing to undo", onclick: doUndo}, "↶ Undo", h("kbd", {class: "kbd"}, "Z")),
			h("button", {class: "btn btn--ghost look-btn", "data-fk": "theme-btn", "aria-haspopup": "dialog", "aria-expanded": ap(ui.pop?.type === "look"), "aria-label": `Look: ${day ? "day" : "night"}, ${PALETTES.find(x => x.id === getPalette())?.label || "Default"} theme`, onclick: () => (ui.pop?.type === "look" ? closePop() : openPop("look", "theme-btn"))},
				h("span", {"aria-hidden": "true"}, day ? "☀" : "☾"), "Look"),
			h("button", {class: "btn btn--icon", "data-fk": "help-btn", "aria-label": "Shortcuts and help", title: "Shortcuts and help (?)", onclick: () => openDrawer("help", "help-btn")}, "?")),
		ui.firstVisit && !choice?.paused ? h("p", {class: "top__tip"}, "Check your party in Setup. Use ? for help.") : null);
}

function renderConditions () {
	const a = e.activeIndex();
	const {pace, weather} = e.cond(a);
	const w = weatherAt(a);
	const locked = e.conditionsLocked;
	return h("div", {class: "top__conds", role: "group", "aria-label": `Conditions from ${segName(e.activeIndex())} on`},
		h("div", {class: "segctl", role: "group", "aria-labelledby": "pace-lbl"},
			h("span", {class: "label", id: "pace-lbl"}, "Pace"),
			h("div", {class: "segctl__btns"}, R.PACE_OPTIONS.map(p => h("button", {
				class: "segctl__btn",
				"aria-pressed": ap(pace === p.id),
				"data-fk": `pace-${p.id}`,
				title: PACE_PLAIN[p.id],
				disabled: locked || R.weatherPace(w, p.id) !== p.id,
				onclick: () => setPace(p.id),
			}, p.label)))),
		h("div", {class: "wx"},
			h("label", {class: "label", for: "wx-sel"}, "Weather"),
			h("select", {class: "select", id: "wx-sel", "data-fk": "wx-sel", disabled: locked, onchange: (ev) => setWeather(ev.target.value)},
				Object.entries(locked ? {[weather]: w} : e.weatherTypes()).map(([k, type]) => h("option", {value: k, selected: k === weather}, R.weatherLabel(type)))),
			h("button", {class: "btn btn--icon", "aria-label": "Roll weather from the area table", title: "Roll weather from the area table", "data-fk": "wx-roll", disabled: locked, onclick: rollWeather}, "🎲")),
		h("p", {class: "top__plain"}, locked ? "Pace and weather are set for this Risk roll. Clear it to change them, or move on." : `${PACE[pace].label}: ${PACE_PLAIN[pace]}${w.speedSteps ? ` · ${w.label}: ${PACE[e.speedPace(a)].label} travel speed` : ""}`));
}

/* ================================ RAIL ================================ */
/* "2 of 3 — one more stop costs the Afternoon": the rest-stop budget in one plain line. */
export function restLine () {
	const r = e.restInfo();
	if (!r.count) return null;
	const tp = e.travelPlan();
	const lost = r.lost ? `${r.dropped.join(" and the ")} lost to rest stops` : null;
	const next = r.nextLoss ? `${r.count % 3 ? `${r.count % 3} of 3 — ` : ""}${r.untilLoss === 1 ? "one more stop" : `${r.untilLoss} more stops`} cost${r.untilLoss === 1 ? "s" : ""} the ${r.nextLoss}` : null;
	const text = [lost, next].filter(Boolean).join(" · ") || `${r.count} today`;
	return {text, miles: tp, danger: r.untilLoss === 1 || !!r.lost};
}
function railGap (j) {
	if (!e.canAddRestAt(j)) return null;
	const before = segName(j);
	return h("li", {class: "rail__gap"}, h("button", {class: "rail__add", "data-fk": `rest-add-${j}`, "aria-label": `Add a rest stop before ${before}`, title: `Add a rest stop before ${before}`, onclick: () => addRest(j)},
		h("span", {"aria-hidden": "true"}, "+"), h("span", {class: "rail__addtxt"}, "rest")));
}
export function renderRail () {
	const bi = e.isDawn ? "dawn" : boardIdx();
	const items = [];
	items.push(h("li", {class: `rail__step rail__step--dawn is-${e.isDawn ? "active" : "resolved"}${bi === "dawn" ? " is-shown" : ""}`},
		h("button", {class: "rail__btn",
			"data-fk": "rail-dawn",
			"aria-current": bi === "dawn" ? "step" : null,
			"aria-label": e.isDawn ? "Dawn: planning the day now" : "Dawn: done for today",
			onclick: () => { if (!e.isDawn) toast("Dawn is done — pace, weather and rest stops can still change from the header and the rail."); }},
		h("span", {class: "rail__name"}, "Dawn"),
		h("span", {class: "rail__status"}, e.isDawn ? "● Now" : "✓ Set out"),
		h("span", {class: "rail__cond"}, e.dawn.route ? e.dawn.route : "Plan the day"))));
	e.s.segments.forEach((sg, i) => {
		const gap = railGap(i);
		if (gap) items.push(gap);
		const st = status(i); const seg = e.seg(i);
		if (sg.dropped) {
			items.push(h("li", {class: "rail__step is-dropped"}, h("div", {class: "rail__btn", role: "group", "aria-label": `${segName(i)}: lost to rest stops`},
				h("span", {class: "rail__name"}, h("s", {}, segName(i))),
				h("span", {class: "rail__status"}, "✕ Lost"),
				h("span", {class: "rail__cond"}, "Lost to rest stops"))));
			return;
		}
		const clickable = st !== "upcoming" && !e.isDawn;
		const stText = {resolved: "✓ Done", active: "● Now", upcoming: "○ Later"}[st];
		if (e.isRest(i)) {
			items.push(h("li", {class: `rail__step rail__step--rest is-${st}${bi === i ? " is-shown" : ""}`},
				h("button", {class: "rail__btn",
					"data-fk": `rail-${i}`,
					"aria-current": bi === i ? "step" : null,
					"aria-disabled": clickable ? null : "true",
					"aria-label": `${segName(i)}: ${stText.slice(2)}. No Risk roll — its Risk carries on.`,
					onclick: () => { if (clickable) showStep(i); else toast(`${segName(i)} comes later.`); }},
				h("span", {class: "rail__name"}, h("span", {"aria-hidden": "true"}, "⛺ "), segName(i).replace("Rest stop", "Rest")),
				h("span", {class: "rail__status"}, stText),
				h("span", {class: "rail__cond"}, "no Risk roll")),
				e.canRemoveRest(i) ? h("button", {class: "rail__x btn btn--icon btn--ghost btn--xs", "data-fk": `rest-x-${i}`, "aria-label": `Remove ${segName(i)}`, title: "Remove this rest stop", onclick: () => removeRest(i)}, "✕") : null));
			return;
		}
		const c = e.cond(i);
		items.push(h("li", {class: `rail__step is-${st}${bi === i ? " is-shown" : ""}`},
			h("button", {
				class: "rail__btn",
				"data-fk": `rail-${i}`,
				"aria-current": bi === i ? "step" : null,
				"aria-disabled": clickable ? null : "true",
				"aria-label": `${segName(i)}: ${stText.slice(2)}${clickable ? `, ${condText(c, seg.history)}` : ""}${seg.risk ? `, Risk roll ${RANGE[seg.risk.range].label} ${seg.risk.total}` : ""}${st === "resolved" ? ". Open to view." : ""}`,
				onclick: () => { if (clickable) showStep(i); else toast(`${segName(i)} comes later.`); },
			},
			h("span", {class: "rail__name"}, segName(i)),
			h("span", {class: "rail__status"}, stText),
			h("span", {class: "rail__cond"}, clickable ? [seg.cond ? "🔒 " : "", `${PACE[c.pace].label} · ${R.weatherLabel(weatherAt(i))}`] : seg.plannedWeather ? `Not started · ${wx(seg.plannedWeather).icon} planned` : "Not started"),
			seg.risk ? riskChip(seg.risk, `${seg.encounterResolved ? " · resolved" : ""}${seg.riskReview ? " · review" : ""}`) : h("span", {class: "rail__norisk"}, clickable ? "No Risk roll yet" : ""))));
	});
	{
		const st = status("camp"); const seg = e.seg("camp");
		const clickable = st !== "upcoming" && !e.isDawn;
		const stText = {resolved: "✓ Done", active: "● Now", upcoming: "○ Later"}[st];
		items.push(h("li", {class: `rail__step rail__step--camp is-${st}${bi === "camp" ? " is-shown" : ""}`},
			h("button", {class: "rail__btn",
				"data-fk": "rail-camp",
				"aria-current": bi === "camp" ? "step" : null,
				"aria-disabled": clickable ? null : "true",
				"aria-label": `Camp: ${stText.slice(2)}${seg.risk ? `, Risk roll ${RANGE[seg.risk.range].label} ${seg.risk.total}` : ""}`,
				onclick: () => { if (clickable) showStep("camp"); else toast("Camp comes later."); }},
			h("span", {class: "rail__name"}, "Camp"),
			h("span", {class: "rail__status"}, stText),
			h("span", {class: "rail__cond"}, clickable ? `🌙 ${e.fireState().lit ? "Fire lit" : e.fireState().none ? "No fire" : "Night"}` : "Not started"),
			seg.risk ? riskChip(seg.risk, seg.encounterResolved ? " · resolved" : "") : h("span", {class: "rail__norisk"}, clickable ? "No Risk roll yet" : ""))));
	}
	const rl = restLine();
	return h("nav", {class: "rail", "aria-label": "Parts of the day"},
		h("ol", {class: "rail__list"}, items),
		rl ? h("p", {class: `rail__note${rl.danger ? " is-warn" : ""}`, role: "status"},
			h("span", {"aria-hidden": "true"}, rl.danger ? "⚠ " : "⛺ "), `Rest stops: ${rl.text}`,
			h("span", {class: "rail__miles"}, ` · ~${rl.miles.miles} of ${rl.miles.fullMiles} miles today`)) : null);
}

/* ================================ FLOW BAR (beats + what's next) ================================ */
function beatMeta (i, b) {
	const seg = e.seg(i);
	if (b === "plan") {
		const people = heroesAt(i);
		const n = people.filter(p => e.slots(i, p.id).length || (i === "camp" ? e.isGuard(p.id) || camp().fire.by === p.id : seg.banter?.[p.id])).length;
		return `${n} of ${people.length} heroes busy`;
	}
	if (b === "rolls") {
		const all = liveCalls(i, "rolls"); const done = all.filter(m => m.done).length;
		return all.length ? `${done} of ${all.length} rolled` : "no rolls needed";
	}
	if (b === "stealth") {
		if (!seg.stealth.on) return "optional · Slow pace";
		const g = e.stealthGroup(i);
		if (g.of == null) return "Incomplete history";
		if (!g.outcome && !g.of) return "No rolls";
		return g.complete ? `${OUTCOME[g.outcome].label} · ${signed(g.rm)} Risk` : `${g.count} of ${g.of} rolled`;
	}
	if (b === "risk") return seg.risk ? `${RANGE[seg.risk.range].icon} ${RANGE[seg.risk.range].label} ${seg.risk.total}` : `d12 + Risk ${fmt(e.rmThrough(i))}`;
	if (b === "guards") {
		const all = liveCalls("camp", "guards"); const done = all.filter(m => m.done).length;
		const posted = e.allGuards().length;
		return !posted ? "nobody on watch" : !seg.risk || !all.length ? `${posted} on watch` : `${done} of ${all.length} rolled`;
	}
	if (b === "carry") return "no Risk roll · carries on";
	if (b === "dayend") return `then Day ${e.s.day + 1}`;
	return "";
}
function beatDisabled (i, b) {
	if (!editable(i)) return true;
	if (b === "dayend") return !e.seg("camp").risk || liveCalls("camp", "guards").some(m => !m.done);
	if (b === "guards") return !e.seg("camp").risk || !e.s.camp.guards.length;
	if (b === "rolls") return !liveCalls(i, "rolls").length && !e.seg(i).risk;
	return false;
}
function clickBeat (i, b) {
	if (ui.itineraryOpen) { ui.itineraryOpen = false; ui.focusNext = "next-btn"; }
	if (b === "rolls" || b === "guards") {
		setBeat(i, b);
		const first = pendingOf(i, b)[0] || liveCalls(i, b)[0];
		if (first && (b === "guards" || !e.seg(i).risk)) openSpot(first.key);
		return;
	}
	setBeat(i, b);
	ui.focusNext = b === "risk" ? e.needsWaterDecision() ? "heat-water" : "risk-roll" : b === "stealth" ? "stealth-yes" : b === "dayend" ? "start-day" : ui.focusNext;
}

/* The last action's confirmation (with Undo) briefly takes the hint's place — it never covers the board. */
function hintOrNotice (hint) {
	const n = ui.notice;
	if (!n) return h("p", {class: "next__hint"}, hint);
	return h("p", {class: "next__hint next__notice"},
		h("span", {class: "next__noticetxt", title: n.msg}, h("span", {"aria-hidden": "true"}, "✓ "), n.msg),
		n.undo && e.canUndo() ? h("button", {class: "btn btn--ghost btn--sm next__undo", "data-fk": "notice-undo", onclick: () => doUndo()}, "Undo", h("kbd", {class: "kbd"}, "Z")) : null);
}

function renderBeats () {
	if (e.isDawn) {
		return h("ol", {class: "beats"}, h("li", {class: "beats__li"}, h("button", {class: "beat", "aria-current": "step", "data-fk": "beat-dawn", onclick: () => { ui.focusNext = "dawn-route"; schedule(); }},
			h("span", {class: "beat__title"}, h("span", {class: "beat__n", "aria-hidden": "true"}, "☀"), "Plan the day"),
			h("span", {class: "beat__meta"}, `${PACE[e.cond(e.activeIndex()).pace].label} · ${R.weatherLabel(wx(e.s.weather))}`))));
	}
	const bi = boardIdx();
	const ed = editable(bi);
	const list = beatsFor(bi);
	const cur = beatOf(bi);
	const ci = list.indexOf(cur);
	const labels = beatLabels(bi);
	return h("ol", {class: "beats"}, list.map((b, n) => {
		const done = !ed || n < ci || (b === "risk" && !!e.seg(bi).risk);
		const isCur = ed && b === cur;
		return h("li", {class: "beats__li"}, h("button", {
			class: `beat${done ? " is-done" : ""}`,
			"aria-current": isCur ? "step" : null,
			"data-fk": `beat-${b}`,
			disabled: beatDisabled(bi, b),
			onclick: () => clickBeat(bi, b),
		},
		h("span", {class: "beat__title"}, h("span", {class: "beat__n", "aria-hidden": "true"}, done && !isCur ? "✓" : n + 1), labels[b]),
		h("span", {class: "beat__meta"}, beatMeta(bi, b))));
	}));
}

function stepLabel (i) {
	if (e.isDawn) return `Dawn · Day ${e.s.day}`;
	if (i === "camp" || e.isRest(i)) return segName(i);
	const travel = e.s.segments.filter(s => !s.dropped && s.kind !== "rest");
	return `${segName(i)} · ${travel.indexOf(e.seg(i)) + 1} of ${travel.length}`;
}

export function renderFlow (narrow, dawnItinerary) {
	const bi = boardIdx(); const a = e.activeIndex();
	const away = bi !== a;
	const ns = nextStep();
	const summary = narrow && e.isDawn
		? h("button", {class: "linkish", "data-fk": "beat-dawn", onclick: () => { ui.focusNext = `dw-pace-${e.cond(a).pace}`; schedule(); }},
			`${PACE[e.cond(a).pace].label} pace · ${wx(e.s.weather).label} · ~${e.travelPlan().miles} miles`)
		: h("p", {class: "next__text"}, h("span", {class: "next__lead"}, away ? `Now in ${segName(a)}: ` : "Next: "), ns.text);
	const text = h("div", {class: "next__txt"}, summary, narrow && e.isDawn && !ui.notice ? null : hintOrNotice(ns.hint));
	const example = e.isDawn && e.s.party.source === "manual" && e.s.party.manualDefault;
	const partySetup = example ? h("div", {class: "next__party"},
		h("span", {}, `Example party · ${e.players.length} heroes`),
		h("button", {class: "btn btn--sm", "data-fk": "dawn-setup", "aria-haspopup": "dialog", onclick: () => openDrawer("setup", "dawn-setup")}, "Setup")) : null;
	const bar = h("section", {class: "flow", "aria-label": e.isDawn ? "Dawn" : `${segName(bi)} steps`},
		narrow ? h("button", {class: "flow__step",
			"data-fk": "itinerary-btn",
			"aria-expanded": ap(ui.itineraryOpen),
			"aria-controls": "jt-itinerary",
			onclick: () => { ui.itineraryOpen = !ui.itineraryOpen; ui.focusNext = "itinerary-btn"; schedule(); }},
		h("strong", {}, stepLabel(bi)),
		h("span", {}, e.isDawn ? `Rest stops (${e.restInfo().count})` : "Itinerary", ui.itineraryOpen ? " ▴" : " ▾")) : renderBeats(),
		h("div", {class: "next", role: "status", "aria-live": "polite", "aria-atomic": "true"},
			narrow ? null : text,
			narrow ? null : partySetup,
			h("div", {class: "next__btns"},
				!away && ns.alt ? h("button", {class: "btn btn--ghost next__alt", "data-fk": "next-alt", title: "The encounter stays flagged and shows in the day's summary", onclick: () => doNext(ns.alt)}, ns.alt.label) : null,
				h("button", {class: "btn btn--primary next__btn", "data-fk": "next-btn", onclick: () => doNext()}, away ? `Back to ${segName(a)}` : ns.label, h("kbd", {class: "kbd"}, "N")))),
		narrow ? partySetup : null);
	if (!narrow) return [renderRail(), bar];
	return [bar, h("div", {id: "jt-itinerary", hidden: !ui.itineraryOpen}, ui.itineraryOpen ? (e.isDawn ? dawnItinerary : [renderBeats(), renderConditions(), renderRail()]) : null),
		h("div", {class: "flow__context", role: "status"}, text)];
}

/* ================================ BOARD ================================ */
/** Extra actions in play at this step (standing + this step), across the party. */
const extraCount = (i) => e.players.reduce((n, p) => n + e.actionsAt(i, p.id) - e.baseActionsAt(i, p.id), 0);
const nextIdx = (i) => { let j = i + 1; while (e.s.segments[j]?.dropped) j++; return e.s.segments[j] ? j : "camp"; };
function renderBoardHead (i, compact) {
	const c = e.cond(i); const w = weatherAt(i);
	const frozen = !!e.seg(i).cond;
	const ed = editable(i);
	const kind = rollAllKind(i);
	const pend = ed && (!e.seg(i).risk || kind === "guards") ? (kind === "guards" ? (e.curWatch() && e.guardDc().dc != null ? 1 : 0) : pendingOf(i, kind).filter(m => !m.manualOnly).length) : 0;
	const src = i === "camp" ? null : carrySource(i);
	const anySlots = Object.keys(e.seg(i).slots).length > 0;
	const wxBits = R.weatherDetails(w);
	return h("div", {class: "boardhead"},
		h("div", {class: "boardhead__title"},
			h("h2", {id: "board-h", class: "boardhead__h"}, i === "camp" ? "Camp board" : e.isRest(i) ? `${segName(i)} · a short pause` : `${segName(i)} board`),
			h("span", {class: "chip tone-neutral"}, frozen ? "🔒 Frozen · " : "", `${PACE[c.pace].label} · ${R.weatherLabel(w)}`),
			compact ? h("span", {class: "boardhead__note"}, "Summary while the spotlight is open") : null),
		!compact && e.isRest(i) ? h("p", {class: "boardhead__plain"}, `Any camp job, plus Campfire and Guard. No Risk roll here — any Risk change carries into ${segName(nextIdx(i))}'s roll. It costs about ${Math.round(8 / 9 * 10) / 10} h of travel.`) : null,
		(!compact || w.intensity === "Extreme") && wxBits.length ? h("p", {class: "boardhead__plain"}, h("strong", {}, `${w.label}: `), wxBits.join(" · ")) : null,
		e.coldHazardAt(i) ? h("p", {class: "boardhead__plain tone-text-warning"}, "Cold hazard: without a successful campfire here, resolve cold exposure at the table.") : null,
		ed && (!e.seg(i).risk || pend) ? h("div", {class: "boardhead__actions"},
			src != null && !e.seg(i).risk ? h("button", {class: "btn btn--sm", "data-fk": "carry", title: `From ${segName(src)}`, onclick: carry}, "Copy jobs, not rolls", h("kbd", {class: "kbd"}, "C")) : null,
			pend ? h("button", {class: "btn btn--sm", "data-fk": "roll-all", onclick: () => rollAllHere(i)}, kind === "guards" ? "🎲 Roll the rest of the night" : `🎲 Roll all remaining (${pend})`) : null,
			!compact && !e.seg(i).risk && e.players.length ? h("button", {class: "btn btn--sm btn--ghost",
				"data-fk": "extra-btn",
				"aria-haspopup": "dialog",
				"aria-expanded": ap(ui.pop?.type === "extra"),
				title: "A feature, a spell or a ruling gives a hero another action here",
				onclick: () => (ui.pop?.type === "extra" ? closePop() : openPop("extra", "extra-btn", {i}))},
			h("span", {"aria-hidden": "true"}, "＋ "), "Extra action", extraCount(i) ? h("span", {class: "tray__count num"}, extraCount(i)) : null) : null,
			!compact && !e.seg(i).risk ? h("button", {class: "btn btn--sm btn--ghost", "data-fk": "clear-board", disabled: !anySlots, onclick: () => { e.clearAssignments(i); ui.sel = null; toast(`Cleared the ${segName(i)} board`, {undo: true}); }}, "Clear board") : null) : null);
}

// A later adjustment or reset can change running Risk. Check the saved roll against its own modifier.
function hasIntactCheckpoint ({risk, riskReview, history}) {
	return !riskReview && history.entries.some(row => row.kind === "history")
		&& Number.isInteger(risk?.d12) && risk.d12 >= 1 && risk.d12 <= 12
		&& Number.isSafeInteger(risk.rm) && risk.d12 + risk.rm === risk.total && Object.hasOwn(RANGE, risk.range);
}

function renderBanner (i) {
	const seg = e.seg(i);
	const {history} = seg;
	if (!history) return null;
	const checkpoint = history.uncertain && hasIntactCheckpoint(seg);
	const warning = history.uncertain && !checkpoint;
	if (editable(i)) {
		return warning ? h("div", {class: "banner banner--warn", role: "status"}, h("p", {}, history.uncertain, " Check the saved result before continuing.")) : null;
	}
	const a = e.activeIndex();
	const detail = checkpoint ? "The saved roll stands. Reopen to review Risk." : history.uncertain || `${condText(e.cond(i), history)} · Base DC ${history.baseDc}. Reopen to preview a correction.`;
	return h("div", {class: `banner${warning ? " banner--warn" : ""}`, role: "status"},
		h("p", {}, h("strong", {}, `${segName(i)} is finished. `), detail),
		h("div", {class: "banner__actions"},
			h("button", {class: "btn", "data-fk": "reopen", "aria-haspopup": "dialog", onclick: ev => openCorrection(i, ev.currentTarget.dataset.fk)}, "↺ Reopen to edit"),
			h("button", {class: "btn btn--ghost", "data-fk": "back-active", onclick: () => showStep(a)}, `Back to ${segName(a)}`)));
}

function tokenEl (i, t, {small = false} = {}) {
	const p = heroAt(i, t.pid) || pl(t.pid);
	const ed = editable(i) && !p.gone;
	const nth = t.k + (i === "camp" && e.s.camp.fire?.by === t.pid ? 1 : 0); // the fire is their 1st camp action
	const multi = e.actionsAt(i, t.pid) > 1 || t.k > 0;
	const sel = !!ui.sel && ui.sel.pid === t.pid && ui.sel.k === t.k;
	/* Banter is an "also": one toggle per hero, on their first token — idle (banter-only) or on top of a job. */
	const bOn = canBanter(i) && t.k === 0 && !!e.seg(i).banter?.[t.pid];
	const showBanter = canBanter(i) && t.k === 0 && (!small || bOn);
	const also = !!t.slot;
	const gIdx = i === "camp" ? (e.watchOf(t.pid)?.idx ?? -1) : -1;
	const duty = i !== "camp" ? null : [e.s.camp.fire?.by === t.pid ? "🔥 fire" : null, gIdx >= 0 ? `🌙 watch ${gIdx + 1}` : null].filter(Boolean).join(" · ");
	return h("div", {class: `token${sel ? " is-selected" : ""}${bOn ? " has-banter" : ""}${small ? " token--sm" : ""}${p.gone ? " is-gone" : ""}`, "data-tok": `${t.pid}:${t.k}`},
		h("button", {
			class: "token__main",
			"data-fk": `tok-${t.pid}-${t.k}`,
			"aria-pressed": ap(sel),
			disabled: !ed || !!e.seg(i).risk,
			draggable: ed && !e.seg(i).risk ? "true" : null,
			"aria-label": `${p.name}${p.gone ? " (left the party)" : ""}${multi ? `, ${ord(nth)} action` : ""}, ${t.slot ? `on ${actName(i, t.slot.activity)}` : e.campish(i) ? "no job" : "idle"}${bOn ? ", also bantering" : ""}${duty ? ` (${duty.replace(/[🔥🌙] /gu, "")})` : ""}. ${sel ? "Selected — pick a job." : "Select to move."}`,
			onclick: (ev) => { ev.stopPropagation(); toggleSel(t); },
			ondragstart: (ev) => dragStart(ev, `tok:${t.pid}:${t.k}`),
			ondragend: dragEnd,
		},
		h("span", {class: "token__disc", "aria-hidden": "true"}, p.initials, multi ? h("span", {class: "token__nth"}, nth + 1) : null),
		h("span", {class: "token__name display"}, p.short),
		p.gone ? h("span", {class: "token__duty token__gone"}, "left the party") : duty ? h("span", {class: "token__duty"}, duty) : null),
		showBanter ? h("button", {
			class: `token__banter${also ? " token__banter--also" : ""}`,
			"aria-pressed": ap(bOn),
			disabled: !ed || small,
			"data-fk": `ban-${t.pid}`,
			"aria-label": also ? `Also bantering: ${p.short} chats while doing ${actName(i, t.slot.activity)} and may earn inspiration` : `Banter: ${p.short} chats along the way and may earn inspiration`,
			title: also ? "Also banter — chats while working, may earn inspiration" : "Banter — chats along the way, may earn inspiration",
			onclick: (ev) => { ev.stopPropagation(); e.toggleBanter(i, t.pid); toast(`${p.short}: ${also ? "also " : ""}Banter ${bOn ? "off" : "on"}`, {undo: true}); },
		}, h("span", {"aria-hidden": "true"}, "💬"), bOn ? h("span", {class: "token__btxt"}, also ? "+ Banter" : "Banter") : null) : null);
}

function renderTray (i, compact) {
	const ed = editable(i);
	const idle = idleTokens(i);
	if (compact && !idle.length) return null;
	const selPlaced = ui.sel && e.slots(i, ui.sel.pid)[ui.sel.k];
	const selName = ui.sel ? pname(ui.sel.pid) : "";
	const notice = ed && !party.choice()?.pending && e.s.party.notice && Date.now() - e.s.party.syncedAt < 15 * 60000 ? e.s.party.notice : null;
	const hint = !ed ? "Read-only. Reopen this step to change anything."
		: i === "camp" ? "Pick a hero and a job, or drag to the fire or night bar."
			: "Pick a hero, then a job. 💬 = banter.";
	return h("section", {
		class: `tray${selPlaced ? " is-target" : ""}${compact ? " tray--compact" : ""}`,
		"aria-labelledby": "tray-h",
		onclick: (ev) => { if (selPlaced && !ev.target.closest("button")) place(i, ui.sel.pid, ui.sel.k, null); },
		...dropZone(() => ed, (d) => { const [kind, pid, k] = d.split(":"); if (kind === "tok") place(i, pid, +k, null); }),
	},
	h("div", {class: "tray__head"},
		h("h3", {id: "tray-h", class: "tray__h"}, e.campish(i) ? "No job yet" : "Idle heroes", h("span", {class: "tray__count num"}, idle.length)),
		compact || ui.sel ? null : h("p", {class: "tray__hint"}, hint)),
	h("div", {class: "tray__tokens"},
		idle.length ? idle.map(t => tokenEl(i, t, {small: compact})) : h("span", {class: "tray__empty"}, "✓ Everyone has a job"),
		selPlaced ? h("button", {class: "btn btn--sm", "data-fk": "to-idle", onclick: (ev) => { ev.stopPropagation(); place(i, ui.sel.pid, ui.sel.k, null); }}, `Return ${selName} to Idle`) : null),
	notice && !compact ? h("p", {class: "tray__notice"}, h("span", {"aria-hidden": "true"}, "↻ "), `From Party Tracker: ${notice}.`) : null);
}

/* A result pill: the board's window onto one call. Click → open it in the spotlight. */
export function resultPill (key, {label = null, short = false} = {}) {
	const m = callModel(key);
	if (!m) return null;
	const cur = ui.spot === key;
	const isNew = ui.justResolved.has(key);
	const who = `${m.p.short}'s ${m.act}`;
	if (m.impossible) return h("span", {class: "rpill rpill--off"}, "⊘ not possible");
	const ed = e.canEdit() && editable(m.i) && (m.type === "guard" || !e.seg(m.i).history?.uncertain);
	if (!ed && m.breakdown && (m.done || m.d20 != null)) {
		const anchor = `rp-${key}`;
		return h("button", {class: `rpill tone-${m.outcome?.tone || "neutral"}`,
			"data-fk": anchor,
			"aria-label": `${who}: ${m.total ?? "total unknown"}. Why?`,
			"aria-haspopup": "dialog",
			"aria-expanded": ap(ui.pop?.anchor === anchor),
			onclick: ev => {
				ev.stopPropagation();
				if (ui.pop?.anchor === anchor) closePop();
				else openPop("why", anchor, {key});
			}},
		h("span", {class: "rpill__total num"}, m.total ?? `d20 ${m.d20}`),
		h("span", {class: "rpill__lbl"}, `${label || m.outcome?.word || "Recorded"} · Why?`));
	}
	if (m.done) {
		const o = m.outcome;
		return h("button", {class: `rpill tone-${o ? o.tone : "neutral"}${cur ? " is-current" : ""}${isNew ? " is-new" : ""}`,
			"data-fk": `rp-${key}`,
			"aria-current": cur ? "true" : null,
			disabled: !ed,
			"aria-label": `${who}: ${m.total}${o ? `, ${o.word}` : ""}. Open in the spotlight to change.`,
			title: "Open in the spotlight",
			onclick: (ev) => { ev.stopPropagation(); openSpot(key); }},
		h("span", {"aria-hidden": "true"}, o ? o.icon : "•"), h("span", {class: "rpill__total num"}, m.total), label ? h("span", {class: "rpill__lbl"}, label) : o ? h("span", {class: "rpill__lbl"}, o.word) : null);
	}
	const note = ed && m.manualOnly ? "Enter total" : ed && m.breakdown?.estimated ? "Estimated" : null;
	return h("button", {class: `rpill rpill--todo${cur ? " is-current" : ""}`,
		"data-fk": `rp-${key}`,
		"aria-current": cur ? "true" : null,
		disabled: !ed,
		"aria-label": `${who}: ${m.manualOnly ? `${m.manualOnly}, ` : ""}${note || "not rolled yet"}${m.dc != null ? `, DC ${m.dc}` : ""}. Open in the spotlight.`,
		title: m.manualOnly ? `${m.manualOnly} · Enter a final total` : "Open in the spotlight",
		onclick: (ev) => { ev.stopPropagation(); openSpot(key); }},
	h("span", {"aria-hidden": "true"}, cur ? "◉" : m.manualOnly ? "✎" : "🎲"), note || label || (m.dc == null ? "DC unknown" : m.tracking ? (short ? "DC by terrain" : "Roll · DC by terrain") : short ? `DC ${m.dc}` : `Roll · DC ${m.dc}`));
}

/* ---------- outcome popover (hover AND keyboard focus) ---------- */
const deltaTxt = (v) => (v ? `${signed(v)} Risk` : "±0 Risk");
export function outcomeList (rows, always = 0) {
	return h("div", {class: "oc__body"},
		h("ul", {class: "oc__list"}, rows.map(r => h("li", {class: "oc__row"},
			h("span", {class: `oc__key tone-${OUTCOME[r.key].tone}`}, h("span", {"aria-hidden": "true"}, OUTCOME[r.key].icon), ` ${OUTCOME[r.key].label}`),
			h("span", {class: "oc__txt"}, r.text || "—"),
			h("span", {class: `delta ${dcls(r.delta)}`}, deltaTxt(r.delta), r.why ? h("span", {class: "oc__why"}, ` · ${r.why}`) : null)))),
		always ? h("p", {class: "oc__always"}, "Whatever the roll: ", h("span", {class: `delta ${dcls(always)}`}, deltaTxt(always))) : null);
}
let ocN = 0;
/* Open the popover toward whichever side has room, so it never runs off-screen. */
function placePop (ev) {
	const oc = ev.currentTarget; const r = oc.getBoundingClientRect();
	const w = Math.min(380, innerWidth * 0.8);
	oc.classList.toggle("is-left", r.right - w < 8 && r.left + w <= innerWidth - 8);
	oc.classList.toggle("is-up", r.bottom + 340 > innerHeight && r.top > 360);
}
export function outcomePop (rows, {title, always = 0, fk = null, label = "outcomes"} = {}) {
	const id = `oc-${++ocN}`;
	return h("span", {class: "oc", onmouseenter: placePop, onfocusin: placePop},
		h("button", {class: "oc__btn", type: "button", "aria-describedby": id, "data-fk": fk, "aria-label": `What each result of ${title} does`, onclick: (ev) => ev.stopPropagation()},
			h("span", {"aria-hidden": "true"}, "ⓘ"), h("span", {class: "oc__lbl"}, label)),
		h("span", {class: "oc__pop", role: "tooltip", id},
			h("span", {class: "oc__title"}, title),
			outcomeList(rows, always)));
}
const stationPop = (i, id, fk) => outcomePop(outcomeRows(i, id), {title: actName(i, id), always: actAlways(i, id), fk});

/* ---------- Cook without fire (an ability or item allows it) ---------- */
const fireBlocksCook = (i, id) => e.campish(i) && id === "cook" && !e.cookNoFireAt(i).on && !e.fireAt(i).lit;
function cookOverride (i, id, compact) {
	if (!e.campish(i) || id !== "cook") return null;
	const c = e.cookNoFireAt(i); const ed = editable(i) && !e.seg(i).risk;
	if (c.on) {
		return h("div", {class: "cookov is-on"},
			h("span", {class: "cookov__flag"}, h("span", {"aria-hidden": "true"}, "⚑ "), "Cooking without a fire", c.reason ? h("span", {class: "muted"}, ` — ${c.reason}`) : null),
			ed && !compact ? [
				h("input", {class: "input input--sm cookov__in",
					"data-fk": "cook-why",
					"aria-label": "Why Cook works without a fire (optional)",
					placeholder: "Why? e.g. Heat Metal, Alchemy Jug…",
					value: c.reason || "",
					onclick: (ev) => ev.stopPropagation(),
					onchange: (ev) => setCookNoFireA(true, ev.target.value.trim(), i),
					onkeydown: (ev) => { if (ev.key === "Enter") ev.target.blur(); }}),
				h("button", {class: "btn btn--sm btn--ghost", "data-fk": "cook-ov-off", onclick: (ev) => { ev.stopPropagation(); setCookNoFireA(false, undefined, i); }}, "Needs a fire again")] : null);
	}
	if (!fireBlocksCook(i, id) || !ed) return null;
	return h("div", {class: "cookov"}, h("button", {class: "btn btn--sm btn--ghost cookov__btn",
		"data-fk": "cook-ov-on",
		title: "For an ability or item that lets the party cook without a campfire",
		onclick: (ev) => { ev.stopPropagation(); setCookNoFireA(true, undefined, i); }}, "Cook without fire…"));
}

/* An available (empty) job: a compact, quieter row you can still drop heroes onto. */
function availItem (i, id, n, compact, inPlay) {
	const def = e.actDef(i, id);
	const block = blockReason(i, id);
	const ed = editable(i) && !e.seg(i).risk;
	const d = block ? null : e.dc(i, id, null);
	const target = ed && !!ui.sel && !block;
	const name = actName(i, id);
	const selName = ui.sel ? pname(ui.sel.pid) : "";
	return h("li", {class: `avail__item${block ? " is-blocked" : ""}${target ? " is-target" : ""}`,
		"data-station": inPlay ? null : id,
		...dropZone(() => ed && !block, (dd) => { const [kind, pid, k] = dd.split(":"); if (kind === "tok") place(i, pid, +k, id); })},
	h("button", {class: "avail__main",
		"data-fk": `add-${id}`,
		disabled: !ed || !!block,
		"aria-label": block ? `${name}: ${block}` : `${name}${d?.dc != null ? `, DC ${d.dc}` : d?.tracking ? ", DC by terrain" : ", no roll"}. ${ui.sel ? `Place ${selName} here` : "Place a hero"}`,
		onclick: (ev) => { ev.stopPropagation(); if (ui.sel) placeSel(i, id); else openPop("place", `add-${id}`, {act: id, i}); }},
	h("span", {class: "avail__icon", "aria-hidden": "true"}, ACT_ICON[id]),
	h("span", {class: "avail__body"},
		h("span", {class: "avail__line"},
			h("span", {class: "avail__name"}, name, inPlay ? " · in play" : ""),
			ed && !block && n < 9 ? h("kbd", {class: "kbd"}, n + 1) : null),
		block ? h("span", {class: "avail__meta"}, "⊘ ", block)
			: h("span", {class: "avail__meta"}, h("span", {class: "avail__dc"}, d.tracking ? "DC by terrain" : d.dc != null ? ["DC ", h("strong", {class: "num"}, d.dc)] : "No roll"),
				compact ? null : h("span", {class: "avail__gist"}, ` · ${ACT_GIST[id] || def.label}`)))),
	stationPop(i, id, `avail-oc-${id}`),
	inPlay ? null : cookOverride(i, id, compact));
}

function station (i, id, n, compact, picking) {
	const def = e.actDef(i, id);
	const parts = e.participants(i, id);
	const block = blockReason(i, id);
	const ed = editable(i) && !e.seg(i).risk;
	const filled = parts.length > 0;
	const d = e.dc(i, id, parts[0]?.slot || null);
	const adv = e.advantage(i, id);
	const target = ed && !!ui.sel && !block;
	const entries = stationEntries(i, id);
	const sum = entries.reduce((a, x) => a + x.value, 0);
	const name = id === "custom" ? "Custom" : def.label;
	const open = ui.why.has(`${i}:${id}`);
	const hasDc = d.dc != null || d.tracking;
	const whyItems = d.tracking
		? [...R.TRACKING_TERRAINS.map(t => `${t.label}: DC ${e.trackingDc(i, t)} (${t.examples.toLowerCase()})`), ...(adv.dis.length ? [`Disadvantage: ${adv.dis.join(", ")}`] : [])]
		: [e.seg(i).history ? `Recorded base DC ${e.seg(i).history.baseDc}` : `Base DC ${e.s.area.baseDc} (${e.s.area.name})`, ...d.notes.map(x => String(x).replace(/\bRM\b/g, "Risk")), ...(adv.adv.length ? [`Advantage: ${adv.adv.join(", ")}`] : []), ...(adv.dis.length ? [`Disadvantage: ${adv.dis.join(", ")}`] : [])];
	const selName = ui.sel ? pname(ui.sel.pid) : "";

	let groupLine = null;
	const asst = !block && e.assistMode(i, id) ? assistInfo(i, id) : null;
	if (asst && parts.length >= 2) groupLine = assistPanel(i, id, asst, ed, compact);
	else if (!asst && parts.length >= 2 && !block && d.dc != null && !d.tracking) {
		const rolled = parts.filter(p => p.slot.total != null);
		const re = entries.find(x => x.kind === "roll");
		if (rolled.length === parts.length) {
			const g = R.evaluateGroupCheck(rolled.map(p => p.slot.total >= d.dc));
			groupLine = h("p", {class: "group"}, h("span", {class: "group__lbl"}, "Group check"),
				h("span", {class: `chip tone-${OUTCOME[g].tone}`}, OUTCOME[g].icon, " ", OUTCOME[g].label),
				re ? h("span", {class: `delta ${dcls(re.value)}`}, `${signed(re.value)} Risk`) : null);
		} else if (!compact) groupLine = h("p", {class: "group"}, h("span", {class: "group__lbl"}, "Group check"), h("span", {class: "muted"}, `${rolled.length} of ${parts.length} rolled — one result for the group`));
	}

	return h("section", {
		class: `station${filled ? " is-filled" : " is-empty"}${block ? " is-blocked" : ""}${target ? " is-target" : ""}`,
		role: "listitem",
		"aria-labelledby": `st-${id}-h`,
		"data-station": id,
		onclick: (ev) => { if (target && !ev.target.closest("button, input, select, label, a")) placeSel(i, id); },
		...dropZone(() => ed && !block, (dd) => { const [kind, pid, k] = dd.split(":"); if (kind === "tok") place(i, pid, +k, id); }),
	},
	h("header", {class: "station__head"},
		h("span", {class: "station__icon", "aria-hidden": "true"}, ACT_ICON[id]),
		h("h3", {class: "station__name", id: `st-${id}-h`}, name),
		ed && !block && !compact && n < 9 ? h("kbd", {class: "kbd", title: `Press ${n + 1} to place the selected hero here`}, n + 1) : null,
		stationPop(i, id, `oc-${id}`),
		filled && entries.length ? h("span", {class: `station__risk delta ${dcls(sum)}`}, `${signed(sum)} Risk`) : null),
	cookOverride(i, id, compact),
	block ? h("p", {class: "station__block"}, h("span", {"aria-hidden": "true"}, "⊘ "), block)
		: compact ? null : h("div", {class: "station__badges"},
			hasDc ? h("button", {class: "dcbtn",
				"aria-expanded": ap(open),
				"aria-controls": `why-${id}`,
				"data-fk": `why-${id}`,
				onclick: (ev) => { ev.stopPropagation(); open ? ui.why.delete(`${i}:${id}`) : ui.why.add(`${i}:${id}`); schedule(); }},
			d.tracking ? "DC by terrain" : h("span", {}, "DC ", h("strong", {class: "num"}, d.dc)), h("span", {class: "dcbtn__why"}, open ? "hide" : "why?"))
				: h("span", {class: "chip tone-neutral"}, e.seg(i).history?.uncertain ? "DC unknown" : "No roll"),
			adv.mode === "adv" ? h("span", {class: "chip tone-good"}, "▲ Advantage · ", adv.adv.join(", ")) : null,
			adv.mode === "dis" ? h("span", {class: "chip tone-warning"}, "▼ Disadvantage · ", adv.dis.join(", ")) : null,
			!adv.mode && adv.adv.length && adv.dis.length ? h("span", {class: "chip tone-neutral"}, "Advantage and disadvantage cancel") : null),
	hasDc && !block && !compact ? h("div", {class: "why inset", id: `why-${id}`, hidden: !open}, h("ul", {}, whyItems.map(x => h("li", {}, x)))) : null,
	compact ? null : h("p", {class: "station__gist"}, [ACT_GIST[id], riskGist(def)].filter(Boolean).join(" · ")),
	filled ? h("ul", {class: "places"}, parts.map(p => placeRow(i, id, p, block, compact))) : null,
	groupLine,
	ed && !block && !compact && !picking ? h("button", {class: "btn btn--sm btn--ghost station__add",
		"data-fk": `add-${id}`,
		onclick: (ev) => { ev.stopPropagation(); if (ui.sel) placeSel(i, id); else openPop("place", `add-${id}`, {act: id, i}); }},
	ui.sel ? `Place ${selName} here` : "+ Place a hero") : null);
}

/* Primary & Secondary: who leads, each helper's modifier, the helper DC (DM can override) and the final total. */
function assistPanel (i, id, a, ed, compact) {
	const res = a.pending
		? h("span", {class: "muted"}, `Waiting for ${a.waiting} roll${a.waiting > 1 ? "s" : ""} — one result for the job`)
		: h("span", {class: `chip tone-${OUTCOME[a.key].tone}`}, OUTCOME[a.key].icon, " ", a.word);
	const entry = stationEntries(i, id).find(x => x.kind === "roll");
	return h("div", {class: "group assist", "data-assist": id},
		h("p", {class: "assist__line"},
			h("span", {class: "group__lbl"}, `${a.lead} leads · ${a.helpers.length} helper${a.helpers.length > 1 ? "s" : ""}`),
			res,
			!a.pending && entry ? h("span", {class: `delta ${dcls(entry.value)}`}, `${signed(entry.value)} Risk`) : null),
		h("p", {class: "assist__sum num", "data-fk": `assist-sum-${id}`}, a.breakdown),
		compact ? null : h("p", {class: "assist__dc"},
			h("label", {for: `hdc-${i}-${id}`}, "Helper DC "),
			ed ? h("input", {class: "input input--num input--xs",
				id: `hdc-${i}-${id}`,
				"data-fk": `hdc-${id}`,
				type: "number",
				min: "1",
				max: "40",
				value: a.helperDcOverride ?? "",
				placeholder: String(a.helperDcBase ?? ""),
				"aria-describedby": `hdc-n-${i}-${id}`,
				onclick: (ev) => ev.stopPropagation(),
				onchange: (ev) => setAssistDcA(i, id, ev.target.value),
				onkeydown: (ev) => { if (ev.key === "Enter") ev.target.blur(); }}) : h("strong", {class: "num"}, a.helperDc),
			h("span", {class: "muted", id: `hdc-n-${i}-${id}`}, a.helperDcOverride != null ? ` set by the DM (usually ${a.helperDcBase})` : " = the job's DC − 5 · a met DC adds +2 / +4 / +6 (none / proficient / expertise), a natural 1 subtracts 6 / 4 / 2")));
}

function placeRow (i, id, {pid, slotIdx: k, slot: sl}, block, compact) {
	const p = heroAt(i, pid) || pl(pid); const def = e.actDef(i, id); const ed = editable(i) && !e.seg(i).risk;
	const needs = e.needsRoll(i, sl);
	const rolled = sl.total != null;
	const b = !needs ? null : rolled ? sl.appliedBonus : e.bonus(i, pid, k);
	const skills = R.getActivitySkills(def);
	const key = `slot:${i}:${pid}:${k}`;
	const showMeta = !compact && ed;
	const assist = !block && e.assistMode(i, id) && e.participants(i, id).length > 1;
	const hr = assist ? e.helperResult(i, pid, k) : null;
	const role = !assist ? null : hr
		? h("span", {class: "place__role"}, h("span", {class: "chip tone-neutral"}, "Helper"),
			hr.kind !== "pending" ? h("span", {class: `delta ${dcls(hr.mod)}`}, hr.mod ? signed(hr.mod) : "±0") : h("span", {class: "muted"}, `DC ${hr.dc} · ${R.ASSIST_TIER_LABEL[hr.tier].toLowerCase()}`),
			ed && !compact ? h("button", {class: "btn btn--xs btn--ghost", "data-fk": `lead-${pid}-${k}`, "aria-label": `Make ${p.short} the Primary for ${def.label}`, onclick: (ev) => { ev.stopPropagation(); setPrimaryA(i, pid, k); }}, "Make primary") : null)
		: h("span", {class: "place__role"}, h("span", {class: "chip tone-good"}, "★ Primary"));
	return h("li", {class: `place${ui.spot === key ? " is-spot" : ""}`},
		tokenEl(i, {pid, k, slot: sl}, {small: compact}),
		role,
		showMeta ? h("div", {class: "place__meta"},
			needs && skills.length > 1 && !rolled ? h("select", {class: "select select--sm", name: `skill-${pid}-${k}`, "aria-label": `${p.short}'s skill for ${def.label}`, "data-fk": `skill-${pid}-${k}`, onchange: (ev) => e.setSkill(i, pid, k, ev.target.value)},
				skills.map(sk => h("option", {value: sk, selected: sk === b.skill}, `${SKILL_LABEL[sk]} ${bonusStr(R.computeActivityBonus(p, def, {skillChoice: sk}).total)}`)))
				: b && Number.isFinite(b.total) ? h("span", {class: "place__bonus"}, h("span", {class: "place__skill"}, SKILL_LABEL[b.skill]), h("strong", {class: "num"}, bonusStr(b.total))) : null,
			def.isTracking && !hr ? h("select", {class: "select select--sm", name: `ter-${pid}-${k}`, "aria-label": `Terrain for ${p.short}'s tracking`, "data-fk": `ter-${pid}-${k}`, onchange: (ev) => e.setTerrain(i, pid, k, ev.target.value)},
				R.TRACKING_TERRAINS.map(t => h("option", {value: t.key, selected: t.key === sl.terrain}, `${t.label} · DC ${e.trackingDc(i, t)}`))) : null,
			id === "custom" ? h("input", {class: "input input--sm",
				name: `cn-${pid}-${k}`,
				"aria-label": `Name ${p.short}'s custom activity`,
				placeholder: "Name the activity",
				"data-fk": `cn-${pid}-${k}`,
				value: sl.customName || "",
				onchange: (ev) => e.setCustomName(i, pid, k, ev.target.value),
				onkeydown: (ev) => { if (ev.key === "Enter") ev.target.blur(); }}) : null,
			b?.toolBonus ? h("span", {class: "place__tool", title: "Tool proficiency applies"}, "🛠 Tool") : null) : null,
		h("div", {class: "place__res"},
			!ed && def.isTracking && e.dc(i, id, sl).dc != null ? h("span", {class: "muted"}, `DC ${hr?.dc ?? e.dc(i, id, sl).dc}`) : null,
			block ? h("span", {class: "place__warn"}, "⊘ move them") : needs ? resultPill(key, {short: showMeta}) : h("span", {class: "place__noroll"}, "No roll")),
		ed && !compact ? h("button", {class: "btn btn--icon btn--ghost place__x", "data-fk": `x-${pid}-${k}`, "aria-label": `Return ${p.short} to Idle`, onclick: (ev) => { ev.stopPropagation(); place(i, pid, k, null); }}, "✕") : null);
}

function assigning (i) {
	const {pid, k} = ui.sel;
	const action = actionLabel(i, pid, k);
	return h("div", {class: "assigning"},
		h("strong", {role: "status"}, `Now assigning ${pname(pid)}${action ? ` · ${action}` : ""}`),
		h("span", {class: "assigning__keys"}, `Pick a job or press 1–${Math.min(9, stationIds(i).length)}.`),
		h("button", {class: "btn btn--sm btn--ghost",
			"data-fk": "cancel-assignment",
			onclick: () => { ui.sel = null; ui.focusNext = `tok-${pid}-${k}`; schedule(); }}, "Cancel", h("kbd", {class: "kbd"}, "Esc")));
}

function renderStations (i, compact, narrow) {
	const ids = stationIds(i);
	const keep = (id) => e.participants(i, id).length > 0;
	const filled = ids.filter(keep);
	const empty = ids.filter(id => !keep(id));
	const ed = editable(i) && !e.seg(i).risk;
	// On a phone keep every placement target together, even jobs that already have participants.
	const picking = narrow && ed && !!ui.sel && !compact;
	const choices = picking ? ids : empty;
	const jobs = !filled.length && ed ? null : h("div", {class: "jobs"},
		h("h3", {class: "jobs__h"}, "Jobs in play", h("span", {class: "tray__count num"}, filled.length)),
		filled.length ? h("div", {class: `stations${compact ? " stations--compact" : ""}`, role: "list", "aria-label": `${segName(i)} jobs in play`}, filled.map(id => station(i, id, ids.indexOf(id), compact, picking)))
			: h("p", {class: "jobs__empty"}, "Nobody had a job."));
	const available = choices.length && !e.seg(i).history && (ed || !compact) ? h("div", {class: "avail"},
		h("h3", {class: "jobs__h jobs__h--quiet"}, "Available jobs", compact || narrow ? null : h("span", {class: "muted avail__tip"}, "drop a hero here · ⓘ shows what each result does")),
		h("ul", {class: "avail__list", role: "list"}, choices.map(id => availItem(i, id, ids.indexOf(id), compact, filled.includes(id))))) : null;
	return h("div", {class: `stations-wrap${compact ? " is-compact" : ""}`},
		ed && ui.sel ? assigning(i) : null,
		picking ? [available, jobs] : [jobs, available]);
}

/* ================================ CAMP: fire + night bar ================================ */
function renderFire (compact) {
	const c = camp(); const ed = editable("camp") && !e.seg("camp").risk;
	const fs = e.fireState();
	if (c.history?.uncertain) return h("p", {class: "muted"}, fs.text);
	const by = c.fire.by;
	const order = [...e.players.map(p => p.id), null];
	const chosen = by || (c.fire.none ? null : undefined);
	const firstFk = chosen !== undefined ? chosen : order[0];
	const o = e.fireOutcome();
	const stakes = outcomeRows("camp", "fire");
	const risk = by ? stakes.find(row => row.key === (o?.key ?? "success")) : c.fire.none ? {delta: 0, why: "no fire"} : null;
	return h("section", {class: `fire${fs.undecided ? " is-undecided" : ""}${c.fire.none ? " is-none" : ""}`,
		"aria-labelledby": "fire-h",
		...dropZone(() => ed, (d) => { const [kind, pid] = d.split(":"); if (kind === "tok" || kind === "guard") chooseFire(pid); })},
	h("div", {class: "fire__head"},
		h("h3", {class: "fire__h", id: "fire-h"}, h("span", {"aria-hidden": "true"}, c.fire.none ? "🌑 " : "🔥 "), c.fire.none ? "No campfire — a cold, dark camp" : "Campfire"),
		outcomePop(stakes, {title: "the campfire roll", fk: "oc-fire"}),
		h("span", {class: `chip tone-${fs.undecided ? "neutral" : fs.tone}`}, fs.undecided ? "Not decided yet" : fs.text),
		risk ? h("span", {class: `delta ${dcls(risk.delta)}`}, `${deltaTxt(risk.delta)} (${risk.why})`) : null,
		by ? resultPill("fire") : null,
		ed && !fs.undecided && !compact ? h("button", {class: "btn btn--sm btn--ghost fire__undo", "data-fk": "fire-clear", onclick: undecideFire}, "Undecide") : null),
	compact ? null : h("div", {class: "fire__pick", role: "radiogroup", "aria-labelledby": "fire-h", "aria-describedby": "fire-sub"},
		order.map(pid => {
			const on = pid === chosen;
			const p = pid ? pl(pid) : null;
			const b = pid ? e.fireBonus(pid).total : null;
			return h("button", {class: `pick${on ? " is-on" : ""}${pid ? "" : " pick--none"}`,
				role: "radio",
				"aria-checked": ap(on),
				disabled: !ed,
				"data-fk": pid === firstFk ? "fire-pick" : `fire-${pid || "none"}`,
				onclick: () => chooseFire(pid)},
			p ? [disc(p, "sm"), h("span", {class: "display"}, p.short), h("span", {class: "pick__b num"}, bonusStr(b))] : "No campfire");
		})),
	compact || !by ? null : fireHelpers(ed),
	compact ? null : h("p", {class: "fire__sub", id: "fire-sub"}, "Building the fire is a Survival or Nature roll (DC ", h("strong", {class: "num"}, e.fireDc().dc), "), made before the other camp jobs. A lit fire adds ",
		h("span", {class: "delta delta--up"}, "+1 Risk"), " and makes Hide Camp harder, even if the roll fails. A critical failure adds ", h("span", {class: "delta delta--up"}, "+2 Risk"), " instead, and nobody can Cook."));
}

/* Helpers on the fire: each uses one of their camp actions and rolls vs the fire DC − 5 (or the DM's helper DC). */
function fireHelpers (ed) {
	const c = camp();
	const a = e.assistMode("camp", "campfire") ? assistInfo("camp", "campfire") : null;
	if (!a) return null;
	const helping = new Set(a.helpers.map(x => x.pid));
	const others = e.players.filter(p => p.id !== c.fire.by);
	return h("div", {class: "fire__help"},
		h("p", {class: "fire__helph"}, h("span", {class: "label"}, "Helpers"), h("span", {class: "muted"}, " — each uses a camp action and rolls Survival or Nature vs the helper DC")),
		ed ? h("div", {class: "fire__helpers", role: "group", "aria-label": "Who helps build the fire"}, others.map(p => {
			const on = helping.has(p.id);
			return h("button", {class: `btn btn--sm${on ? " is-on" : ""}`, "aria-pressed": ap(on), "data-fk": `fire-help-${p.id}`, onclick: () => toggleFireHelperA(p.id)}, on ? `✓ ${p.short}` : `+ ${p.short}`);
		})) : null,
		a.helpers.length ? h("div", {class: "fire__helpres"},
			h("ul", {class: "places"}, a.helpers.map(x => h("li", {class: "place"}, disc(pl(x.pid), "sm"), h("span", {class: "display"}, x.name),
				ed && x.kind === "pending" ? h("select", {class: "select select--sm", "data-fk": `fire-sk-${x.pid}`, "aria-label": `${x.name}'s skill for helping with the fire`, onchange: (ev) => e.setSkill("camp", x.pid, x.k, ev.target.value)},
					R.getActivitySkills(e.actDef("camp", "campfire")).map(sk => h("option", {value: sk, selected: sk === x.skill}, `${SKILL_LABEL[sk]} ${bonusStr(R.computeActivityBonus(pl(x.pid), e.actDef("camp", "campfire"), {skillChoice: sk}).total)}`)))
					: h("span", {class: "muted"}, SKILL_LABEL[x.skill] || ""),
				h("span", {class: "muted"}, R.ASSIST_TIER_LABEL[x.tier].toLowerCase()),
				resultPill(`slot:camp:${x.pid}:${x.k}`, {short: true})))),
			assistPanel("camp", "campfire", a, ed, false)) : null);
}

/* After the Night Risk roll the night plays one watch at a time: passed · current · still to come. */
function watchPhase (w) {
	if (!e.seg("camp").risk || w.unwatched) return "plan";
	const at = e.nightAt();
	return w.idx < at ? "passed" : w.idx === at ? "current" : "future";
}
function watchBlock (w, ev, ed, compact) {
	const hit = ev && ev.watch.idx === w.idx;
	const waiting = hit && ev.pending;
	const ph = watchPhase(w);
	if (w.unwatched) {
		return h("li", {class: `watch watch--none${hit ? " is-hit" : ""}`, style: {flex: "1 1 0"}},
			h("span", {class: "watch__time num"}, w.label),
			h("span", {class: "watch__who"}, "Nobody on watch"),
			h("span", {class: "watch__mean"}, "If something comes, the party is surprised."),
			hit ? h("span", {class: "watch__hit"}, "⚡ It comes now") : null);
	}
	const p = pl(w.pids[0] || w.pid);
	const o = w.outcome;
	const n = e.s.camp.guards.length;
	const night = e.seg("camp").risk && editable("camp");
	const rolled = w.pids.every(pid => e.s.camp.guardRolls[pid]?.total != null);
	const showNext = night && ph === "current" && rolled;
	const phTxt = {passed: "passed", current: "on watch now", future: "still to come"}[ph];
	const team = w.pids.map(pname).join(" & ");
	const shared = w.pids.length > 1;
	const free = e.players.filter(x => !e.isGuard(x.id));
	return h("li", {class: `watch is-${ph}${hit ? (ph === "future" ? " is-fated" : " is-hit") : ""}${waiting ? " is-waiting" : ""}${o ? ` is-${o.key}` : ""}${w.pids.some(x => ui.spot === `guard:${x}`) ? " is-spot" : ""}${shared ? " is-shared" : ""}`,
		style: {flex: "1 1 0"},
		"data-guard": w.pid,
		"aria-current": ph === "current" ? "step" : null,
		"aria-label": `Watch ${w.idx + 1} of ${n}, ${w.label}: ${team}${shared ? " (one group check)" : ""}${phTxt ? `, ${phTxt}` : ""}${o ? `, ${OUTCOME[o.key].label}` : rolled ? ", DC unknown" : ph === "future" ? "" : ", not rolled"}${hit ? ". Something comes on this watch — the roll that matters." : ""}`,
		draggable: ed ? "true" : null,
		ondragstart: (dev) => dragStart(dev, `guard:${w.pid}`),
		ondragend: dragEnd,
		...dropZone(() => ed, (d) => {
			const [kind, from] = d.split(":");
			if (kind === "guard" && from !== w.pid) moveGuardTo(from, w.idx);
			else if (kind === "tok" && !e.isGuard(from)) { toggleGuardA(from); const g = e.s.camp.guards; if (g.length - 1 !== w.idx) moveGuardTo(from, w.idx); }
		}),
	},
	h("span", {class: "watch__top"}, h("span", {class: "watch__n"}, `Watch ${w.idx + 1}`, ph === "current" ? h("span", {class: "watch__now"}, " · now") : null), h("span", {class: "watch__time num"}, w.label)),
	h("span", {class: "watch__who"}, w.pids.map(x => disc(pl(x), "sm")), h("span", {class: "display"}, team)),
	shared ? h("span", {class: "watch__mean"}, o ? ["Group check: ", h("strong", {}, OUTCOME[o.key].label), ` (${o.passes} of ${o.of} passed)`] : "One group check — all pass: advantage on initiative · at least half: not surprised") : null,
	ph === "future" ? null : h("span", {class: "watch__res"}, w.pids.map(x => {
		const io = e.guardOutcome(x);
		const dc = e.guardDc().dc ?? "unknown";
		return resultPill(`guard:${x}`, {label: shared ? `${pname(x)}${io ? ` · ${io.key === "success" || io.key === "critSuccess" ? "pass" : "fail"}` : ` · DC ${dc}`}` : io ? GUARD_STAKES[io.key].short : `Perception · DC ${dc}`});
	})),
	!compact && !rolled && !shared ? h("span", {class: "watch__mean"}, ph === "plan" ? "Rolls Perception when the night reaches this watch" : ph === "future" ? "Waits for the night to reach this watch" : "Rolls Perception now — decides surprise") : null,
	hit ? h("span", {class: "watch__hit"}, ph === "future" ? "⚡ Something comes on this watch" : waiting ? `⚡ The roll that matters — ${team}'s Perception` : "⚡ This was the roll that mattered") : null,
	showNext ? h("button", {class: "btn btn--sm btn--primary watch__next", "data-fk": "watch-next", onclick: nextWatchA}, w.idx + 1 >= n ? "Dawn comes →" : "Next watch →") : null,
	ed && !compact && shared ? h("span", {class: "watch__mates"}, w.pids.slice(1).map(x => h("button", {class: "btn btn--xs btn--ghost", "data-fk": `g-x-${x}`, "aria-label": `Take ${pname(x)} off watch ${w.idx + 1}`, onclick: () => toggleGuardA(x)}, `✕ ${pname(x)}`))) : null,
	ed && !compact && free.length ? h("select", {class: "select select--sm watch__share",
		"data-fk": `g-share-${w.pid}`,
		"aria-label": `Add a hero to watch ${w.idx + 1} (same hours, one group check)`,
		onchange: (ev) => { const v = ev.target.value; ev.target.value = ""; if (v) joinWatchA(v, w.pid); }},
	h("option", {value: ""}, "+ Share this watch…"), free.map(x => h("option", {value: x.id}, x.short))) : null,
	ed && !compact ? h("span", {class: "watch__ctl"},
		h("button", {class: "btn btn--icon btn--ghost btn--xs", "aria-label": `Move ${p.short} to an earlier watch`, title: "Earlier", "data-fk": `g-up-${w.pid}`, disabled: w.idx === 0, onclick: () => moveGuardTo(w.pid, w.idx - 1)}, "◀"),
		h("button", {class: "btn btn--icon btn--ghost btn--xs", "aria-label": `Move ${p.short} to a later watch`, title: "Later", "data-fk": `g-dn-${w.pid}`, disabled: w.idx === n - 1, onclick: () => moveGuardTo(w.pid, w.idx + 1)}, "▶"),
		h("button", {class: "btn btn--icon btn--ghost btn--xs", "aria-label": `Take ${p.short} off watch`, title: "Off watch", "data-fk": `g-x-${w.pid}`, onclick: () => toggleGuardA(w.pid)}, "✕")) : null);
}

function renderNight (compact) {
	const ed = editable("camp") && !e.seg("camp").risk;
	const ws = e.watches();
	const ev = e.nightEvent();
	const g = e.s.camp.guards;
	const non = e.players.filter(p => !e.isGuard(p.id));
	const adv = e.guardAdvantage();
	const r = e.seg("camp").risk;
	return h("section", {class: "night", "aria-labelledby": "night-h"},
		h("div", {class: "night__head"},
			h("h3", {class: "night__h", id: "night-h"}, h("span", {"aria-hidden": "true"}, "🌙 "), "Night watch"),
			h("span", {class: "muted"}, g.length ? `${g.length} watch${g.length > 1 ? "es" : ""} · ${Math.round(480 / g.length / 60 * 10) / 10} h each` : "Nobody on watch yet"),
			outcomePop(outcomeRows("camp", "guard"), {title: "a guard's Perception roll", fk: "oc-guard"}),
			adv.mode === "adv" ? h("span", {class: "chip tone-good"}, "▲ Advantage · ", adv.adv.join(", ")) : null,
			adv.mode === "dis" ? h("span", {class: "chip tone-warning"}, "▼ Disadvantage · ", adv.dis.join(", ")) : null,
			r && r.range === "empty" ? h("span", {class: "chip tone-neutral"}, "○ Quiet night — nothing comes") : null),
		h("div", {class: "night__sky"},
			h("ol", {class: "nightbar",
				"aria-label": "The night from 10 pm to 6 am, split between the guards",
				...dropZone(() => ed, (d) => { const [kind, pid] = d.split(":"); if (kind === "tok" && !e.isGuard(pid)) toggleGuardA(pid); })},
			ws.map(w => watchBlock(w, ev, ed, compact))),
			h("div", {class: "night__ticks", "aria-hidden": "true"}, ["10 pm", "12 am", "2 am", "4 am", "6 am"].map((t, n) => h("span", {style: {left: `${n * 25}%`}}, t)))),
		ed && !compact ? h("div", {class: "night__add"},
			h("span", {class: "label"}, "Add to the watch"),
			non.length ? non.map(p => h("button", {class: "btn btn--sm", "data-fk": `g-add-${p.id}`, onclick: () => toggleGuardA(p.id)}, `+ ${p.short}`)) : h("span", {class: "muted"}, "Everyone is on watch."),
			h("span", {class: "night__tip muted"}, "Each button adds a new watch. To keep watch together, use “+ Share this watch…” on a watch — same hours, one group check. Drag a block to reorder.")) : null,
		compact ? null : h("p", {class: "night__rule muted"}, r ? "The night goes one watch at a time: the guards on watch roll Perception, then “Next watch →”. Guards sharing a watch make one group check (all pass: advantage on initiative · at least half: not surprised · fewer: surprised · all fail: a free round). Guards only decide surprise — they never change Risk."
			: "After the Night Risk roll, the night goes one watch at a time and each guard rolls Perception when their watch comes; guards sharing a watch make one group check. Guards only decide surprise — they never change Risk."));
}

function renderCampSite (compact) {
	if (compact) return null;
	const c = e.s.camp; const ed = editable("camp");
	return h("div", {class: "site"},
		h("label", {class: "label", for: "camp-site"}, "Camp site"),
		h("input", {class: "input",
			id: "camp-site",
			"data-fk": "camp-site",
			value: c.site,
			placeholder: "e.g. Hollow under the split oak",
			disabled: !ed,
			onchange: (ev) => e.setSite(ev.target.value),
			onkeydown: (ev) => { if (ev.key === "Enter") ev.target.blur(); }}));
}

/* ================================ STEALTH ================================ */
/* Party stealth is ONE group check: a live tally against the rule's thresholds. */
const SNEAK_RM = {critSuccess: -2, success: -1, fail: 0, critFail: 2};
function sneakTally (g) {
	const {of: N, passes: pass, fails: fail} = g;
	if (!N) return null;
	const left = Math.max(0, N - pass - fail);
	const half = Math.ceil(N / 2);
	const best = R.evaluateGroupCheck([...Array(pass + left).fill(true), ...Array(fail).fill(false)]);
	const worst = R.evaluateGroupCheck([...Array(pass).fill(true), ...Array(fail + left).fill(false)]);
	const rows = [
		{key: "critSuccess", rule: `All ${N} pass`, hit: (k) => k === N},
		{key: "success", rule: `${half}+ pass`, hit: (k) => k >= half && k < N},
		{key: "fail", rule: `Under ${half} pass`, hit: (k) => k > 0 && k < half},
		{key: "critFail", rule: "All fail", hit: (k) => k === 0},
	];
	const possible = new Set(rows.filter(r => { for (let k = pass; k <= pass + left; k++) if (r.hit(k)) return true; return false; }).map(r => r.key));
	let status;
	if (!left) status = h("span", {}, "Final: ", h("strong", {}, OUTCOME[best].label), " ", h("span", {class: `delta ${dcls(SNEAK_RM[best])}`}, deltaTxt(SNEAK_RM[best])));
	else if (best === worst) status = h("span", {}, "Already locked in: ", h("strong", {}, OUTCOME[best].label), ` (${left} still to roll)`);
	else {
		const need = Math.max(0, half - pass);
		status = h("span", {}, `${left} still to roll — `, need > 0 && need <= left ? `${need} more pass${need > 1 ? "es" : ""} reach${need > 1 ? "" : "es"} ${OUTCOME.success.label} (−1)` : pass + left === N && fail === 0 ? `all ${left} must pass for ${OUTCOME.critSuccess.label} (−2)` : `best now: ${OUTCOME[best].label}`);
	}
	return h("div", {class: "tally", role: "status", "aria-live": "polite"},
		h("p", {class: "tally__count"},
			h("span", {class: "tally__pass"}, h("span", {"aria-hidden": "true"}, "✔ "), h("strong", {class: "num"}, pass), " pass"),
			h("span", {class: "tally__fail"}, h("span", {"aria-hidden": "true"}, "✘ "), h("strong", {class: "num"}, fail), " fail"),
			h("span", {class: "muted"}, `of ${N}`),
			h("span", {class: "tally__status"}, status)),
		h("ol", {class: "tally__scale", "aria-label": "Group check thresholds"}, rows.map(r => {
			const now = !left && r.key === best;
			return h("li", {class: `tally__step tone-${OUTCOME[r.key].tone}${now ? " is-now" : possible.has(r.key) ? " is-possible" : " is-out"}`},
				h("span", {class: "tally__rule"}, r.rule),
				h("span", {class: "tally__out"}, OUTCOME[r.key].label),
				h("span", {class: `delta ${dcls(SNEAK_RM[r.key])}`}, deltaTxt(SNEAK_RM[r.key])));
		})));
}
function renderStealth (i) {
	if (i === "camp" || e.isRest(i)) return null;
	const seg = e.seg(i); const ed = editable(i) && !seg.risk;
	const avail = e.stealthAvailable(i);
	const beat = beatOf(i);
	if (!avail && !seg.stealth.on) return null;
	if (seg.history?.uncertain) return h("p", {class: "muted"}, "Party stealth · DC and party size unknown. ", stealthHeroes(i).map(p => `${p.short}: ${seg.stealth.rolls[p.id] ?? "unknown"}`).join(" · "));
	const issue = stealthHistoryIssue(seg);
	if (issue) return h("p", {class: "muted"}, issue);
	if (!avail) {
		return h("div", {class: "banner banner--warn", role: "status"},
			h("p", {}, h("strong", {}, "⚠ Party stealth is unavailable unless the party travels at Slow pace."), " These rolls do not count toward Risk."),
			ed ? h("button", {class: "btn", "data-fk": "stealth-unavailable-off", onclick: () => e.toggleStealth(i)}, "Turn party stealth off") : null);
	}
	const on = seg.stealth.on;
	if (!on && (!ed || beat !== "stealth")) return null;
	const g = e.stealthGroup(i);
	if (!on) {
		return h("section", {class: "ask card", "aria-labelledby": "ask-h"},
			h("span", {class: "ask__icon", "aria-hidden": "true"}, "🤫"),
			h("div", {class: "ask__txt"},
				h("h3", {class: "ask__h", id: "ask-h"}, "Will the party sneak?"),
				h("p", {class: "muted"}, `Slow pace lets everyone move quietly. Each hero rolls Stealth vs DC ${g.dc}; it's one group check: all pass −2 · at least half pass −1 · under half ±0 · all fail +2.`)),
			h("div", {class: "ask__btns"},
				h("button", {class: "btn btn--primary", "data-fk": "stealth-yes", disabled: !ed, onclick: () => startStealth(i)}, "Yes — everyone rolls Stealth"),
				h("button", {class: "btn btn--ghost", "data-fk": "stealth-no", disabled: !ed, onclick: () => skipStealth(i)}, "No, skip to Risk")));
	}
	return h("section", {class: "sneak", "aria-labelledby": "sneak-h"},
		h("div", {class: "sneak__head"},
			h("h3", {class: "sneak__h", id: "sneak-h"}, h("span", {"aria-hidden": "true"}, "🤫 "), "Party stealth"),
			h("span", {class: "chip tone-neutral"}, `DC ${g.dc}`),
			h("span", {class: "muted"}, "Group check"),
			g.complete && g.outcome ? [h("span", {class: `chip tone-${OUTCOME[g.outcome].tone}`}, OUTCOME[g.outcome].icon, " ", OUTCOME[g.outcome].label), h("span", {class: `delta ${dcls(g.rm)}`}, deltaTxt(g.rm))] : null,
			ed ? h("button", {class: "btn btn--sm btn--ghost sneak__off", "data-fk": "stealth-off", onclick: () => { e.toggleStealth(i); toast("Party stealth off", {undo: true}); }}, "Not sneaking") : null),
		sneakTally(g),
		h("ul", {class: "sneak__list"}, stealthHeroes(i).map(p => h("li", {class: "sneak__item"}, disc(p, "sm"), h("span", {class: "display"}, p.short), resultPill(`stealth:${i}:${p.id}`)))));
}

/* ================================ SUPPLIES ================================ */
export function renderSupplies () {
	return h("footer", {class: "supplies", "aria-label": "Supplies"},
		h("span", {class: "label"}, "Expedition stock"),
		e.s.supplies.items.map(it => {
			const d = e.daysLeft(it);
			const low = d <= 2;
			return h("button", {class: `supply${low ? " is-low" : ""}`, "data-fk": `sup-${it.id}`, "aria-haspopup": "dialog", "aria-label": `${it.name}: ${it.count} left, about ${d === Infinity ? "unlimited" : d} days. Edit`, onclick: () => openPop("supply", `sup-${it.id}`, {id: it.id})},
				low ? h("span", {"aria-hidden": "true"}, "⚠ ") : null, `${it.name} · `, h("strong", {class: "num"}, d === Infinity ? "∞" : d), ` day${d === 1 ? "" : "s"}`);
		}),
		e.s.forageFound ? h("span", {class: "supplies__note"}, `+${e.s.forageFound} rations foraged today`) : null);
}

/* One line for the settled evening, shown once the night has begun. */
function eveningSummary () {
	const o = e.fireOutcome(); const by = camp().fire.by;
	const fire = by ? `🔥 ${pname(by)}'s fire: ${o ? OUTCOME[o.key].label.toLowerCase() : "not rolled"}` : camp().fire.none ? "🌑 no fire" : "no fire decided";
	const jobs = stationIds("camp").filter(id => e.participants("camp", id).length).map(id => {
		const ps = e.participants("camp", id);
		const done = ps.filter(p => p.slot.total != null).length;
		return `${actName("camp", id)} ${done}/${ps.length}`;
	});
	return fire + (jobs.length ? ` · ${jobs.join(" · ")}` : " · no camp jobs");
}

/* ================================ BOARD COLUMN ================================ */
export function renderBoard (i, {compact, narrow}) {
	const isCamp = i === "camp";
	/* Night phase: the evening (fire, jobs) is settled, so it shrinks to a summary and the night bar leads. */
	const nightPhase = isCamp && !!e.seg("camp").risk;
	const past = compact || nightPhase;
	return h("section", {class: `board${editable(i) ? "" : " is-readonly"}${compact ? " is-compact" : ""}${nightPhase ? " is-night" : ""}${e.isRest(i) ? " board--rest" : ""}`, "aria-labelledby": "board-h"},
		renderBoardHead(i, compact),
		isCamp ? h("div", {class: "campset"}, nightPhase ? null : h("div", {class: "campset__row"}, renderFire(compact), renderCampSite(compact)), renderNight(compact)) : null,
		nightPhase && !compact ? h("div", {class: "board__evening"},
			h("span", {class: "board__evelbl"}, "The evening"),
			h("span", {class: "board__evetxt"}, eveningSummary()),
			h("button", {class: "btn btn--sm btn--ghost", "data-fk": "evening-toggle", "aria-expanded": ap(!!ui.eveningOpen), onclick: () => { ui.eveningOpen = !ui.eveningOpen; schedule(); }}, ui.eveningOpen ? "Hide" : "Show")) : null,
		nightPhase && !ui.eveningOpen ? null : nightPhase ? renderFire(true) : null,
		nightPhase ? null : renderTray(i, compact),
		nightPhase && !ui.eveningOpen ? null : renderStations(i, past, narrow),
		isCamp && !past ? h("p", {class: "muted board__foot"}, "Guards also take a camp job — the watch is at night, the jobs are in the evening. Building the fire is the builder's camp action; ＋ Extra action gives them a job too.") : null,
		e.isRest(i) && !compact ? h("p", {class: "muted board__foot"}, "A rest stop has every camp job plus Campfire and Guard. Cook needs someone on Campfire (or the override).") : null);
}
export {renderBanner, renderStealth, assignedCount, callsFor};
