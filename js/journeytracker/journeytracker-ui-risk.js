// Journey Tracker page — the Risk column: the number, the range bar and odds, the Risk roll, adjustments and the breakdown.
import {RANGE, signed} from "./journeytracker-engine.js";
import {h} from "./journeytracker-ui-dom.js";
import {e, ui, toast, schedule, ap, fmt, dcls, segName, boardIdx, editable, riskTarget, spread, beatOf, doRiskRoll, resolveEnc, nudge, pl} from "./journeytracker-ui-core.js";
import {rtone} from "./journeytracker-ui-board.js";
import {openCorrection, projectedRoll} from "./journeytracker-ui-correction.js";

/* ================================ RISK COLUMN ================================ */
const BAR_MIN = -4; const BAR_MAX = 20; const CELLS = BAR_MAX - BAR_MIN + 1;
const clampV = (v) => Math.max(BAR_MIN, Math.min(BAR_MAX, v));
const pctL = (v) => (clampV(v) - BAR_MIN) / CELLS * 100;
const pctC = (v) => pctL(v) + 50 / CELLS;

function riskBar (rm, risk) {
	const rr = e.s.area.riskRanges;
	const bands = [["empty", BAR_MIN, rr.mild.min - 1], ["mild", rr.mild.min, rr.moderate.min - 1], ["moderate", rr.moderate.min, rr.intense.min - 1], ["intense", rr.intense.min, BAR_MAX]];
	const lo = pctL(rm + 1); const hi = pctL(rm + 12) + 100 / CELLS;
	const rangeTxt = (k, a, b) => (k === "empty" ? `≤${fmt(b)}` : k === "intense" ? `${a}+` : `${a}–${b}`);
	return h("div", {class: "rbar"},
		h("div", {class: "rbar__ghost", "data-anim": "ghost", "data-left": lo, "data-width": Math.max(0, hi - lo), "aria-hidden": "true"}, h("span", {class: "rbar__ghostlbl"}, "a d12 lands here")),
		h("div", {class: "riskbar__track", role: "img", "aria-label": `Risk ${fmt(rm)} on a scale: ${bands.map(([k, a, b]) => `${RANGE[k].label} ${rangeTxt(k, a, b)}`).join(", ")}`},
			bands.map(([k, a, b]) => h("div", {class: `riskbar__band riskbar__band--${k}`, style: {width: `${(b - a + 1) / CELLS * 100}%`}}))),
		risk ? h("span", {class: "rbar__hit", style: {left: `${pctC(risk.total)}%`}, "aria-hidden": "true", title: `Last roll ${risk.total}`}, "◆") : null,
		h("span", {class: "rbar__marker", "data-anim": "marker", "data-left": pctC(rm), "aria-hidden": "true"}, "▲"),
		h("div", {class: "rbar__labels", "aria-hidden": "true"}, bands.map(([k, a, b]) => h("span", {class: `rbar__bl rbar__bl--${k}`, style: {left: `${pctL(a)}%`, width: `${(b - a + 1) / CELLS * 100}%`}},
			h("span", {}, RANGE[k].label), h("span", {class: "num"}, rangeTxt(k, a, b))))));
}

function renderRiskRoll (t, seg, rm) {
	const ed = editable(t);
	const r = seg.risk;
	const isCamp = t === "camp";
	const kids = [h("h2", {class: "rroll__h", id: "rroll-h"}, isCamp ? "Night Risk roll" : `Risk roll · ${segName(t)}`)];
	if (e.isDawn || e.isRest(t)) {
		let j = e.isDawn ? 0 : t + 1;
		while (e.s.segments[j] && (e.s.segments[j].dropped || e.isRest(j))) j++;
		const nx = e.s.segments[j] ? segName(j) : "Camp";
		kids[0] = h("h2", {class: "rroll__h", id: "rroll-h"}, e.isDawn ? "Risk roll" : "No Risk roll here");
		kids.push(h("p", {class: "muted"}, e.isDawn ? `The first Risk roll comes at the end of the ${nx}.` : `A rest stop has no Risk roll. Anything that changes Risk here carries into the ${nx} roll.`));
		return h("section", {class: "rroll", "aria-labelledby": "rroll-h"}, kids);
	}
	const needsWater = isCamp && e.needsWaterDecision();
	const heat = isCamp && e.heatWeather();
	if (heat) {
		const answer = e.s.camp.waterDrank;
		kids.push(h("div", {class: "field"},
			h("label", {class: "field__label", for: "heat-water"}, "Did the party drink enough water today?"),
			h("select", {class: "select",
				id: "heat-water",
				"data-fk": "heat-water",
				disabled: !ed || !!r,
				onchange: (ev) => {
					if (e.setWaterDrank(ev.target.value === "yes")) toast(ev.target.value === "yes" ? "Water consumption recorded." : `No water · +${heat.noWaterRisk} Risk`, {undo: true});
				}},
			h("option", {value: "", selected: answer == null, disabled: true}, "Choose before rolling"),
			h("option", {value: "yes", selected: answer === true}, "Yes — the party drank"),
			h("option", {value: "no", selected: answer === false}, `No — add +${heat.noWaterRisk} Risk`))));
	}
	if (!r) {
		if (!ed) return h("section", {class: "rroll", "aria-labelledby": "rroll-h"}, kids, h("p", {class: "muted"}, "No roll recorded."));
		kids.push(
			h("button", {class: "btn btn--primary btn--lg rroll__btn", "data-fk": "risk-roll", disabled: !ed || needsWater, onclick: () => doRiskRoll()}, "🎲 Roll Risk", h("kbd", {class: "kbd"}, "R")),
			h("form", {class: "rroll__typed",
				onsubmit: (ev) => {
					ev.preventDefault();
					const v = parseInt(ev.target.elements.d12.value, 10);
					if (!(v >= 1 && v <= 12)) { ui.d12Err = "Type the d12 face: a number from 1 to 12."; ui.focusNext = "d12-in"; schedule(); return; }
					doRiskRoll(v);
				}},
			h("label", {for: "d12-in", class: "rroll__tl"}, "Rolled at the table: d12"),
			h("input", {class: "input input--num",
				id: "d12-in",
				name: "d12",
				type: "number",
				min: "1",
				max: "12",
				inputmode: "numeric",
				placeholder: "1–12",
				"data-fk": "d12-in",
				disabled: !ed || needsWater,
				"aria-invalid": ui.d12Err ? "true" : null,
				"aria-describedby": ui.d12Err ? "d12-err" : null}),
			h("button", {class: "btn", type: "submit", disabled: !ed || needsWater}, "Use")),
			ui.d12Err ? h("p", {class: "err", id: "d12-err", role: "alert"}, ui.d12Err) : null,
			h("p", {class: "rroll__formula mono"}, `d12 ${rm < 0 ? "\u2212" : "+"} ${Math.abs(rm)} Risk`),
			isCamp ? h("p", {class: "rroll__camp muted"}, e.s.camp.guards.length > 1 ? `If it isn't Quiet, a 1d${e.s.camp.guards.length} picks which watch it falls on.` : e.s.camp.guards.length ? "If it isn't Quiet, it falls on the only watch." : "If it isn't Quiet, it comes while nobody is on watch.") : null);
	} else {
		const RG = RANGE[r.range];
		const ev = isCamp ? e.nightEvent() : null;
		kids.push(
			h("div", {class: `rres tone-${rtone(r.range)}`},
				h("span", {class: "rres__num display num"}, r.total),
				h("span", {class: "rres__txt"},
					h("strong", {class: "rres__range"}, h("span", {"aria-hidden": "true"}, RG.icon), ` ${RG.label}`),
					h("span", {class: "mono rres__f"}, r.d12 == null || r.rm == null ? "Incomplete history · roll details unknown" : `d12 ${r.d12} ${r.rm < 0 ? "\u2212" : "+"} Risk ${Math.abs(r.rm)}${r.by === "typed" ? " · typed" : ""}`))),
			seg.riskReview ? h("p", {class: "rres__hint"}, h("strong", {}, "Review this roll. "), `With corrected Risk: ${projectedRoll(seg.riskReview)}. The recorded result stands.`) : null,
			ed ? h("p", {class: "rres__hint"}, RG.hint) : null,
			ev ? h("p", {class: "rres__watch"}, h("span", {"aria-hidden": "true"}, "🌙 "), `Watch ${ev.rolledShift} of ${ev.die}${ev.pid ? ` — ${pl(ev.pid).short}` : " — nobody on watch"}`) : null);
		if (r.range === "intense") {
			kids.push(seg.encounterResolved
				? h("p", {class: "chip tone-ok enc-done"}, "✓ Encounter resolved · Risk reset to 0")
				: !ed ? h("button", {class: "btn", "data-fk": "enc-reopen", "aria-haspopup": "dialog", onclick: ev => openCorrection(t, ev.currentTarget.dataset.fk)}, "Reopen to resolve encounter")
					: h("div", {class: "encounter", role: "alert"},
						h("p", {}, h("strong", {}, "● Intense — run an encounter now."), " When it's over, mark it resolved: Risk resets to 0 with a visible entry in the breakdown. You can also move on first — it stays flagged and shows at Day's end."),
						h("button", {class: "btn btn--danger", "data-fk": "enc-resolve", disabled: !ed, onclick: () => resolveEnc(t)}, "Encounter resolved — reset Risk")));
		}
		if (ed) kids.push(h("button", {class: "btn btn--ghost btn--sm", "data-fk": "clear-risk", onclick: () => { e.clearRisk(t); toast("Risk roll cleared", {undo: true}); ui.focusNext = "risk-roll"; }}, "Clear this roll"));
	}
	const hot = ed && !r && beatOf(t) === "risk";
	return h("section", {class: `rroll${hot ? " is-hot" : ""}`, "aria-labelledby": "rroll-h"}, kids);
}

function manualAction (row) {
	if (row.kind !== "manual" || !row.id) return null;
	const manual = e.s.rmManual.find(m => m.id === row.id);
	if (!manual) return null;
	const i = manual.at === "camp" ? "camp" : Number(manual.at.slice(4));
	if (!editable(i)) {
		return h("button", {class: "btn btn--ghost btn--xs",
			"data-fk": `reopen-${row.id}`,
			"aria-haspopup": "dialog",
			"aria-label": `Reopen ${segName(i)} to edit “${row.label}”`,
			onclick: ev => openCorrection(i, ev.currentTarget.dataset.fk)}, "Reopen");
	}
	return h("button", {class: "btn btn--icon btn--ghost btn--xs",
		"data-fk": `remove-${row.id}`,
		"aria-label": `Remove “${row.label}”`,
		onclick: () => { if (e.removeManual(row.id)) toast("Adjustment removed", {undo: true}); }}, "✕");
}

function renderLedger () {
	const L = e.ledger();
	const groups = [];
	for (const x of L) { let g = groups.at(-1); if (!g || g.where !== x.where) groups.push(g = {where: x.where, items: []}); g.items.push(x); }
	const now = e.rmNow();
	let run = 0;
	return h("section", {class: "ledger"},
		h("button", {class: "ledger__toggle", "aria-expanded": ap(ui.ledgerOpen), "aria-controls": "ledger-body", "data-fk": "ledger-toggle", onclick: () => { ui.ledgerOpen = !ui.ledgerOpen; schedule(); }},
			h("span", {class: "ledger__title"}, "Risk breakdown"),
			h("span", {class: "muted num"}, `${L.length} entr${L.length === 1 ? "y" : "ies"} = ${fmt(now)}`),
			h("span", {class: "ledger__chev", "aria-hidden": "true"}, ui.ledgerOpen ? "▾" : "▸")),
		h("div", {id: "ledger-body", class: "ledger__body", hidden: !ui.ledgerOpen},
			h("p", {class: "ledger__start"}, h("span", {}, "The day starts at"), h("span", {class: "num"}, "0")),
			groups.length ? groups.map((g, gi) => {
				const sub = g.items.reduce((a, x) => a + x.value, 0);
				run += sub;
				/* At camp the day's segments fold into one line — the camp entries are what matter now. */
				const fold = boardIdx() === "camp" && g.where !== "Camp" && !ui.ledgerDayOpen;
				if (fold) {
					const lastDay = groups.findLastIndex(x => x.where !== "Camp");
					if (gi !== lastDay) return null;
					const daySub = groups.slice(0, gi + 1).reduce((a, x) => a + x.items.reduce((b, y) => b + y.value, 0), 0);
					const n = groups.slice(0, gi + 1).reduce((a, x) => a + x.items.length, 0);
					return h("div", {class: "ledger__group ledger__group--fold"},
						h("h3", {class: "ledger__where"}, h("span", {}, "The day's travel"), h("span", {class: "num muted"}, `${signed(daySub)} → ${fmt(run)}`)),
						h("button", {class: "btn btn--xs btn--ghost ledger__unfold", "data-fk": "ledger-day", onclick: () => { ui.ledgerDayOpen = true; schedule(); }}, `Show ${n} entr${n === 1 ? "y" : "ies"}`));
				}
				return h("div", {class: "ledger__group"},
					h("h3", {class: "ledger__where"}, h("span", {}, g.where), h("span", {class: "num muted"}, `${signed(sub)} → ${fmt(run)}`)),
					h("ul", {class: "ledger__list"}, g.items.map((x, ri) => h("li", {class: "ledger__item"},
						x.kind === "history" ? h("details", {class: "ledger__label"},
							h("summary", {"data-fk": `ledger-history-${gi}-${ri}`, "aria-label": `Saved Risk details for ${g.where}`}, "Saved Risk details"),
							h("p", {}, x.label))
							: h("span", {class: "ledger__label"}, x.label.replace(/\bRM\b/g, "Risk"), x.kind === "reset" ? h("span", {class: "tag"}, "reset") : null),
						h("span", {class: `delta ${dcls(x.value)} num`}, signed(x.value)),
						manualAction(x)))));
			}) : h("p", {class: "muted ledger__empty"}, "Nothing has changed Risk yet today."),
			h("p", {class: "ledger__total"}, h("span", {}, "Risk now"), h("strong", {class: "num"}, fmt(now)))));
}

export function renderRiskCol () {
	const t = riskTarget(); const a = e.activeIndex();
	const seg = e.seg(t);
	const rm = e.isDawn ? 0 : e.rmThrough(t);
	const c = spread(rm);
	return h("aside", {class: "riskcol", "aria-label": "Risk"},
		h("div", {class: "risk__numrow"},
			h("output", {class: `risk__num display num risk__num--${rm <= 0 ? "safe" : rm < 4 ? "low" : rm < 7 ? "caution" : "danger"}`, "data-risk": rm, "aria-labelledby": "risk-lbl"}, fmt(rm)),
			h("div", {class: "risk__side"},
				h("span", {class: "risk__lbl", id: "risk-lbl"}, t === a ? "Risk now" : `Risk after ${segName(t)}`),
				h("span", {class: "muted risk__explain"}, "Added to the d12 when you roll Risk. Lower is safer."))),
		seg.history ? null : h("section", {class: "risk", "aria-labelledby": "risk-lbl"},
			riskBar(rm, seg.risk),
			h("p", {class: "odds"}, h("span", {class: "odds__lead"}, "If you roll now:"),
				Object.entries(c).filter(([, n]) => n).map(([k, n]) => h("span", {class: `odds__item odds--${k}`},
					h("span", {"aria-hidden": "true"}, RANGE[k].icon), ` ${RANGE[k].label} `, h("strong", {class: "num"}, `${Math.round(n / 12 * 100)}%`))))),
		renderRiskRoll(t, seg, rm),
		seg.history && !editable(t) ? null : h("section", {class: "adjust", "aria-labelledby": "adj-h"},
			h("span", {class: "adjust__h", id: "adj-h"}, `Adjust Risk · ${segName(a)}`),
			h("div", {class: "adjust__row"},
				h("input", {class: "input adjust__why", name: "adj-why", "aria-label": "Reason for the adjustment (optional)", placeholder: "Reason (optional)", "data-fk": "adj-why", value: ui.nudgeReason, oninput: (ev) => { ui.nudgeReason = ev.target.value; }}),
				h("button", {class: "btn", "data-fk": "adj-down", "aria-label": "Lower Risk by 1", onclick: () => nudge(-1)}, "−1"),
				h("button", {class: "btn", "data-fk": "adj-up", "aria-label": "Raise Risk by 1", onclick: () => nudge(1)}, "+1"))),
		renderLedger());
}
