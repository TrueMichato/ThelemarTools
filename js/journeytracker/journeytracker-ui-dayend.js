// Journey Tracker page — Day's end: how the day went, encounters still flagged, supplies, tomorrow's weather, the note.
import {h} from "./journeytracker-ui-dom.js";
import {R, OUTCOME} from "./journeytracker-engine.js";
import {e, ui, schedule, fmt, condText, setBeat, startNewDay, wx, pl, resolveEnc, editable} from "./journeytracker-ui-core.js";
import {riskChip} from "./journeytracker-ui-board.js";
import {openCorrection} from "./journeytracker-ui-correction.js";

/* An Intense roll never blocks the day; anything not marked resolved is listed here so it isn't forgotten. */
function unresolvedBlock (list) {
	if (!list.length) return null;
	return h("div", {class: "sheet__flagged", role: "status"},
		h("h3", {class: "sheet__bh"}, h("span", {"aria-hidden": "true"}, "⚡ "), list.length === 1 ? "Encounter left flagged" : `${list.length} encounters left flagged`),
		h("ul", {class: "sheet__list"}, list.map(u => h("li", {},
			h("span", {class: "sheet__name"}, u.where),
			h("span", {class: "muted"}, [`Intense ${u.total}`, u.watchLabel ? `watch ${u.watch + 1} (${u.watchLabel})` : null, u.pid ? `${pl(u.pid).short} on watch` : null].filter(Boolean).join(" · ")),
			editable(u.index) ? h("button", {class: "btn btn--sm", "data-fk": `flag-${u.at}`, onclick: () => resolveEnc(u.index)}, "Mark resolved")
				: h("button", {class: "btn btn--sm", "data-fk": `flag-${u.at}`, "aria-haspopup": "dialog", onclick: ev => openCorrection(u.index, ev.currentTarget.dataset.fk)}, "Reopen to resolve")))),
		h("p", {class: "muted"}, "You can still start the next day — the timeline keeps the flag."));
}

/* Used, foraged — and "short N" when the party needed more than it had (0 → 0 is not "−4 used"). */
function supplyDelta (it) {
	const have = it.count + it.gained; const short = Math.max(0, it.used - have);
	const parts = [it.used - short ? `−${it.used - short} used` : null, it.gained ? `+${it.gained} foraged` : null].filter(Boolean);
	return h("span", {class: "muted num"}, parts.join(" · ") || (short ? null : "no change"),
		short ? h("span", {class: "sheet__short"}, `${parts.length ? " · " : ""}short ${short}`) : null);
}

/* Who did what, step by step — one line per hero, every action in order (heroes can hold several). */
export function jobsBlock (rows) {
	const steps = rows.filter(r => r.jobs.length);
	if (!steps.length) return null;
	/* An outcome key gets its icon; a helper's modifier ("+4", "−6") is shown as it is. */
	const resultTag = (res) => {
		if (!res) return null;
		const O = OUTCOME[res];
		if (O) return h("span", {class: `sheet__res tone-${O.tone}`, title: O.label}, ` ${O.icon}`);
		const tone = /^\+/.test(res) ? "good" : /^[\u2212-]/.test(res) ? "danger" : "neutral";
		return h("span", {class: `sheet__res tone-${tone}`, title: "Helper's modifier"}, ` ${res}`);
	};
	const heroLine = (jobs) => {
		const by = new Map();
		for (const j of jobs) { if (!by.has(j.who)) by.set(j.who, []); by.get(j.who).push(j); }
		return [...by].map(([who, js]) => h("span", {class: "sheet__job"}, h("strong", {}, who), " ",
			js.map((j, n) => [n ? ", " : "", j.act, resultTag(j.result)])));
	};
	return h("div", {class: "sheet__block sheet__block--wide"},
		h("h3", {class: "sheet__bh"}, "Who did what"),
		h("ul", {class: "sheet__jobs"}, steps.map(r => h("li", {}, h("span", {class: "sheet__name"}, r.name), h("span", {class: "sheet__jobline"}, heroLine(r.jobs))))));
}

export function renderDayEnd () {
	const sum = e.daySummary();
	const w = sum.nextWeather ? wx(sum.nextWeather) : null;
	const ev = e.nightEvent();
	const where = [e.s.dateLabel && e.s.dateLabel !== `Day ${sum.day}` ? e.s.dateLabel : null, e.s.area.name || null].filter(Boolean).join(" · ");
	return h("section", {class: "sheet card", "aria-labelledby": "sheet-h"},
		h("div", {class: "sheet__head"},
			h("h2", {id: "sheet-h", class: "sheet__h"}, `Day ${sum.day} is done`),
			h("p", {class: "muted"}, `${where ? `${where}. ` : ""}Check the day, add a note, then start Day ${sum.day + 1}.`)),
		unresolvedBlock(sum.unresolvedEncounters),
		h("div", {class: "sheet__grid"},
			h("div", {class: "sheet__block"},
				h("h3", {class: "sheet__bh"}, "How the day went"),
				h("ul", {class: "sheet__list"},
					sum.segments.map(sg => sg.dropped ? h("li", {class: "is-dropped"}, h("span", {class: "sheet__name"}, h("s", {}, sg.name)), h("span", {class: "muted"}, "Lost to rest stops"), h("span"))
						: sg.kind === "rest" ? h("li", {}, h("span", {class: "sheet__name"}, "⛺ Rest stop"), h("span", {class: "muted"}, "camp-style jobs"), h("span", {class: "muted"}, "Risk carried on"))
							: h("li", {}, h("span", {class: "sheet__name"}, sg.name), h("span", {class: "muted"}, condText(sg.cond, sg.history)), sg.risk ? riskChip(sg.risk) : h("span", {class: "muted"}, "No Risk roll"))),
					h("li", {}, h("span", {class: "sheet__name"}, "Camp"), h("span", {class: "muted"}, sum.fire), sum.camp ? riskChip(sum.camp) : h("span", {class: "muted"}, "No Risk roll"))),
				ev ? h("p", {class: "sheet__ev"}, h("span", {"aria-hidden": "true"}, "⚡ "), `Night: watch ${ev.rolledShift} of ${ev.die}. ${ev.text}`) : null,
				h("p", {class: "sheet__facts"},
					h("span", {}, "Encounters: ", h("strong", {class: "num"}, sum.encounters)),
					h("span", {}, "Risk at day's end: ", h("strong", {class: "num"}, fmt(sum.rmEnd)), " → resets to 0"))),
			h("div", {class: "sheet__block"},
				h("h3", {class: "sheet__bh"}, "Expedition stock"),
				sum.waterDrank === false ? h("p", {class: "muted"}, "The party did not drink water; none was deducted.") : null,
				h("ul", {class: "sheet__list"}, sum.supplies.map(it => h("li", {},
					h("span", {class: "sheet__name"}, it.name),
					h("span", {class: "num"}, `${it.count} → `, h("strong", {}, it.after), it.unit ? ` ${it.unit}` : ""),
					supplyDelta(it)))),
				h("h3", {class: "sheet__bh"}, `Weather for Day ${sum.day + 1}`),
				w ? h("div", {class: "sheet__wx"},
					h("span", {class: "sheet__wxname"}, R.weatherLabel(w)),
					h("button", {class: "btn btn--sm", "data-fk": "reroll-wx", onclick: () => { e.rerollPreviewWeather(); schedule(); }}, "🎲 Reroll")) : null,
				h("p", {class: "muted sheet__wxfx"}, w ? R.weatherDetails(w).join(" · ") || "No active modifiers." : "Tomorrow’s weather is previewed in the editing tab.")),
			jobsBlock([...sum.segments.filter(sg => !sg.dropped).map(sg => ({name: sg.kind === "rest" ? "⛺ Rest stop" : sg.name, jobs: sg.jobs})), {name: "Camp", jobs: sum.campJobs}]),
			h("div", {class: "sheet__block sheet__block--wide"},
				h("label", {class: "sheet__bh", for: "day-note"}, "Note for the timeline"),
				h("textarea", {class: "input sheet__note", id: "day-note", "data-fk": "day-note", rows: "3", placeholder: "What happened today? (optional)", oninput: (ev2) => { ui.note = ev2.target.value; }}, ui.note))),
		h("div", {class: "sheet__actions"},
			h("button", {class: "btn btn--primary btn--lg", "data-fk": "start-day", onclick: startNewDay}, `Start Day ${sum.day + 1}`),
			h("button", {class: "btn btn--ghost", "data-fk": "back-camp", onclick: () => { setBeat("camp", "risk"); ui.focusNext = "next-btn"; }}, "Back to the Night Risk"),
			h("span", {class: "muted"}, `Day ${sum.day + 1} opens at Dawn: pace, weather, rest stops and supplies first.`)));
}
