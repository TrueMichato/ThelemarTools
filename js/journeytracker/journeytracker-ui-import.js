// Journey Tracker page — bringing old DM Screen journeys over: the picker (a modal <dialog>) and the report banner that
// says what was imported, from where, and what could not come across. The import itself lives in js/journeytracker.js.
import {ui, schedule} from "./journeytracker-ui-core.js";
import {h} from "./journeytracker-ui-dom.js";

const rootEl = () => document.getElementById("jt-root");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "Session 4 · panel 2 — Road to Waterdeep" → "Session 4 · panel 2": the name is shown on its own line. */
const whereOf = (label) => `${label || ""}`.split(" — ")[0] || "DM Screen";

/**
 * Ask which old journeys to bring over. A modal dialog: the page behind it is inert, Tab stays inside, Esc cancels,
 * and focus goes back to where it was.
 *
 * @param {{sourcePath:string, label:string, name:string, dayCount:number}[]} items From planImport (picker mode).
 * @returns {Promise<string[]|null>} The chosen source paths, or null when cancelled.
 */
export function pPickImports (items) {
	return new Promise(resolve => {
		const back = document.activeElement;
		const chosen = new Set(items.map(it => it.sourcePath));
		let result = null;

		const go = h("button", {class: "btn btn--primary", type: "submit", "data-fk": "imp-go"});
		const sync = () => {
			go.textContent = chosen.size ? `Import ${plural(chosen.size, "journey")}` : "Pick a journey to import";
			go.disabled = !chosen.size;
		};

		const rows = items.map((it, ix) => {
			const id = `imp-${ix}`;
			return h("li", {class: "imp__item"},
				h("input", {type: "checkbox",
					id,
					class: "imp__check",
					checked: true,
					onchange: (ev) => { if (ev.target.checked) chosen.add(it.sourcePath); else chosen.delete(it.sourcePath); sync(); }}),
				h("label", {for: id, class: "imp__label"},
					h("span", {class: "imp__name display"}, it.name || "Untitled journey"),
					h("span", {class: "imp__meta"}, `${whereOf(it.label)} · ${it.dayCount > 1 ? `Day ${it.dayCount}, ${plural(it.dayCount - 1, "day")} done` : "Day 1"}`)));
		});

		const dlg = h("dialog", {class: "imp", "aria-labelledby": "imp-h", "aria-describedby": "imp-d"},
			h("form", {class: "imp__form",
				method: "dialog",
				onsubmit: (ev) => { ev.preventDefault(); result = [...chosen]; dlg.close(); }},
			h("h2", {class: "imp__h display", id: "imp-h"}, "Bring your DM Screen journeys over"),
			h("p", {class: "imp__lede", id: "imp-d"},
				`Your DM Screen has ${plural(items.length, "journey")} from its old Journey Tracker panel. Each one you pick becomes its own journey here, in the journey switcher.`),
			h("ul", {class: "imp__list", "aria-label": "Journeys to import"}, rows),
			h("p", {class: "imp__note"}, "Your DM Screen save is left exactly as it is. You can do this again later from the journey switcher (Import from DM Screen…)."),
			h("div", {class: "imp__btns"},
				h("button", {class: "btn btn--ghost", type: "button", "data-fk": "imp-cancel", onclick: () => dlg.close()}, "Not now"),
				go)));
		sync();

		dlg.addEventListener("close", () => {
			dlg.remove();
			if (back?.isConnected) back.focus({preventScroll: true});
			resolve(result);
		}, {once: true});
		(rootEl() || document.body).append(dlg);
		dlg.showModal();
		dlg.querySelector(".imp__check")?.focus();
	});
}

/**
 * Set the report the page shows after an import (until dismissed or the DM switches journey).
 * @param {{names:string[], from:string[], notes:string[], unmapped:{label:string, detail?:string}[], players?:string}} report
 */
export function setImportReport (report) { ui.importReport = report; schedule(); }

/** The quiet "imported from the DM Screen" banner, with what changed behind a disclosure. */
export function renderImportReport () {
	const r = ui.importReport;
	if (!r) return null;
	const n = r.names.length;
	const what = n === 1 ? `“${r.names[0]}”` : `${n} journeys`;
	const details = [
		...r.from.map(f => ({label: f, kind: "from"})),
		...r.notes.map(t => ({label: t, kind: "note"})),
		...r.unmapped.map(u => ({label: u.detail ? `${u.label} — ${u.detail}` : u.label, kind: "gap"})),
	];
	const gaps = r.unmapped.length;
	return h("section", {class: "banner imp-report", role: "status", "aria-label": "Imported from the DM Screen"},
		h("div", {class: "imp-report__body"},
			h("p", {}, h("strong", {}, `Imported ${what} from the DM Screen.`),
				n > 1 ? " The others are in the journey switcher." : "",
				gaps ? ` ${plural(gaps, "thing")} couldn't come across.` : " Everything came across.",
				" Your DM Screen save wasn't changed."),
			details.length ? h("details", {class: "imp-report__details"},
				h("summary", {"data-fk": "imp-details"}, "Details"),
				h("ul", {class: "imp-report__list"}, details.map(d => h("li", {class: `imp-report__${d.kind}`}, d.label)))) : null),
		h("div", {class: "banner__actions"},
			h("button", {class: "btn btn--ghost btn--sm", "data-fk": "imp-dismiss", onclick: () => { ui.importReport = null; ui.focusNext = "journey-btn"; schedule(); }}, "Dismiss")));
}
