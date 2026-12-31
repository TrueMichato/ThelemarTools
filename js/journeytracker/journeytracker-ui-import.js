// Journey Tracker page — bringing old DM Screen journeys over: the picker (a modal <dialog>) and the report banner that
// says what was imported, from where, and what could not come across. The import itself lives in js/journeytracker.js.
import {hooks, ui, schedule} from "./journeytracker-ui-core.js";
import {h} from "./journeytracker-ui-dom.js";

const rootEl = () => document.getElementById("jt-root");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function renderImportOffer () {
	const J = hooks.journeys;
	const offer = J.offer();
	const id = "jt-import-offer";
	if (!offer) return h("div", {id, hidden: true});
	const retryReview = offer.error && !offer.dismiss;
	return h("section", {id, class: `banner imp-offer${offer.error ? " banner--warn" : ""}`, "aria-label": "DM Screen import"},
		h("p", {role: offer.error ? "alert" : "status"}, offer.error
			? `${offer.dismiss ? "Could not save “Not now”." : "Could not finish the DM Screen import."} ${offer.error}`
			: `Your DM Screen has ${plural(offer.count, "journey")} you can import.`),
		h("div", {class: "banner__actions"},
			h("button", {class: "btn btn--sm", "data-fk": retryReview ? "imp-retry" : "imp-review", "aria-haspopup": "dialog", onclick: J.pImportDmScreen}, retryReview ? "Retry" : "Review import"),
			h("button", {class: "btn btn--sm btn--ghost", "data-fk": offer.dismiss ? "imp-retry" : "imp-later", onclick: J.pDismissImport}, offer.dismiss ? "Retry Not now" : "Not now")));
}

export function refreshImportOffer () {
	document.getElementById("jt-import-offer")?.replaceWith(renderImportOffer());
}

/**
 * Ask which old journeys to bring over. A modal dialog: the page behind it is inert, Tab stays inside, Esc cancels,
 * and the caller restores focus after the decision is saved.
 *
 * @returns {Promise<object[]|null>} The chosen items in board order, or null when cancelled.
 */
export function pPickImports (items, {preview, reuse, replaceExamples, live}) {
	return new Promise(resolve => {
		const chosen = new Set(items.map(it => it.sourcePath));
		const selection = () => items.filter(it => chosen.has(it.sourcePath));
		let result = null;

		const go = h("button", {class: "btn btn--primary", type: "submit", "data-fk": "imp-go"});
		const effect = h("p", {class: "imp__effect", role: "status", "aria-atomic": "true"});
		const sync = () => {
			go.textContent = chosen.size ? `Import ${plural(chosen.size, "journey")}` : "Pick a journey to import";
			go.disabled = !chosen.size;
			const selected = selection();
			const {rows, nextManual} = preview(selected);
			const additions = rows.filter(row => row.added?.length);
			effect.replaceChildren();
			if (!selected.length) return;
			effect.append(reuse ? `“${selected[0].name}” will fill the unused first journey. ` : "Your current journey will stay open. ");
			if (!nextManual) {
				effect.append(live ? "Uses the live party. Your manual party won’t change." : "Your manual party won’t change.");
				return;
			}
			effect.append(replaceExamples ? "These heroes will replace the example party:" : "These heroes will join the shared manual party for all journeys. Existing heroes stay:");
			for (const {item, added} of additions) effect.append(h("span", {}, `${item.location}: ${added.join(", ")}.`));
		};

		const rows = items.map((it, ix) => {
			const id = `imp-${ix}`;
			return h("li", {class: "imp__item"},
				h("input", {type: "checkbox",
					id,
					"data-fk": id,
					class: "imp__check",
					checked: true,
					onchange: (ev) => { if (ev.target.checked) chosen.add(it.sourcePath); else chosen.delete(it.sourcePath); sync(); }}),
				h("label", {for: id, class: "imp__label"},
					h("span", {class: "imp__name display"}, it.name || "Untitled journey"),
					h("span", {class: "imp__meta"}, `${it.location} · Day ${it.dayCount}${it.journey.state.timeline.length ? `, ${plural(it.journey.state.timeline.length, "day")} done` : ""}`)));
		});

		const dlg = h("dialog", {class: "imp", "aria-labelledby": "imp-h", "aria-describedby": "imp-d"},
			h("form", {class: "imp__form",
				method: "dialog",
				onsubmit: (ev) => { ev.preventDefault(); if (chosen.size) { result = selection(); dlg.close(); } }},
			h("h2", {class: "imp__h display", id: "imp-h"}, "Import from DM Screen"),
			h("p", {class: "imp__lede", id: "imp-d"}, "Each selection becomes a separate journey. Your DM Screen save won’t change."),
			h("ul", {class: "imp__list", "aria-label": "Journeys to import"}, rows),
			effect,
			h("p", {class: "imp__note"}, "You can return to this list from Journeys → Import from DM Screen…"),
			h("div", {class: "imp__btns"},
				h("button", {class: "btn btn--ghost", type: "button", "data-fk": "imp-cancel", onclick: () => dlg.close()}, "Not now"),
				go)));
		sync();

		dlg.addEventListener("close", () => {
			dlg.remove();
			resolve(result);
		}, {once: true});
		(rootEl() || document.body).append(dlg);
		dlg.showModal();
		dlg.querySelector(".imp__check")?.focus();
	});
}

/**
 * Set the report the page shows after an import (until dismissed or the DM switches journey).
 * @param {{names:string[], trips:object[], from:string[], notes:string[], unmapped:{label:string, detail?:string}[]}} report
 */
export function setImportReport (report) { ui.importReport = report; schedule(); }

function importedTrip ({id, name, location, day}) {
	const J = hooks.journeys;
	const label = `${name} · ${location} · Day ${day}`;
	return h("div", {class: "imp-report__trip"},
		h("span", {}, label),
		id === J.current() ? h("strong", {}, "Open now") : h("button", {class: "btn btn--sm",
			"aria-label": `Open imported journey: ${label}`,
			"data-fk": `imp-open-${id}`,
			onclick: () => J.pSwitch(id).then(() => { ui.focusNext = "journey-btn"; schedule(); }).catch(J.reportError)}, "Open imported journey"));
}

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
				gaps ? ` ${plural(gaps, "thing")} couldn't come across.` : " Everything came across.",
				" Your DM Screen save wasn't changed."),
			r.trips.map(importedTrip),
			details.length ? h("details", {class: "imp-report__details"},
				h("summary", {"data-fk": "imp-details"}, "Details"),
				h("ul", {class: "imp-report__list"}, details.map(d => h("li", {class: `imp-report__${d.kind}`}, d.label)))) : null),
		h("div", {class: "banner__actions"},
			h("button", {class: "btn btn--ghost btn--sm", "data-fk": "imp-dismiss", onclick: () => { ui.importReport = null; ui.focusNext = "journey-btn"; schedule(); }}, "Dismiss")));
}
