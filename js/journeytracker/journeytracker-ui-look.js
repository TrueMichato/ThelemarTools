// Journey Tracker page — the Look popover: day/night (the site's night mode) and the page's colour theme.
import {h} from "./journeytracker-ui-dom.js";
import {ui, ap, PALETTES, getPalette, setPalette, isDay, setDayNight} from "./journeytracker-ui-core.js";

export function lookPop () {
	const day = isDay(); const cur = getPalette();
	/* Radiogroup: one tab stop, arrows/Home/End move and select (like the Encounter Workspace picker). */
	const pick = (idx) => { const p = PALETTES[(idx + PALETTES.length) % PALETTES.length]; setPalette(p.id); ui.focusNext = `pal-${p.id}`; };
	return [
		h("h3", {class: "pop__h", id: "pop-h"}, "Look"),
		h("div", {class: "segctl__btns look__dn", role: "group", "aria-label": "Day or night"},
			h("button", {class: "segctl__btn", "aria-pressed": ap(!day), "data-fk": "look-night", onclick: () => { setDayNight(false); ui.focusNext = "look-night"; }}, "☾ Night"),
			h("button", {class: "segctl__btn", "aria-pressed": ap(day), "data-fk": "look-day", onclick: () => { setDayNight(true); ui.focusNext = "look-day"; }}, "☀ Day")),
		h("p", {class: "label look__lbl", id: "pal-lbl"}, "Colour theme"),
		h("div", {class: "look__pals", role: "radiogroup", "aria-labelledby": "pal-lbl"}, PALETTES.map((p, idx) => {
			const on = p.id === cur;
			return h("button", {class: "look__pal",
				role: "radio",
				"aria-checked": ap(on),
				tabindex: on ? "0" : "-1",
				"data-fk": `pal-${p.id}`,
				onclick: () => pick(idx),
				onkeydown: (ev) => {
					const k = ev.key;
					if (k === "ArrowRight" || k === "ArrowDown") { ev.preventDefault(); pick(idx + 1); } else if (k === "ArrowLeft" || k === "ArrowUp") { ev.preventDefault(); pick(idx - 1); } else if (k === "Home") { ev.preventDefault(); pick(0); } else if (k === "End") { ev.preventDefault(); pick(PALETTES.length - 1); }
				}},
			h("span", {class: `look__sw look__sw--${p.id}`, "aria-hidden": "true"}),
			h("span", {class: "look__name"}, p.label),
			h("span", {class: "look__desc"}, p.desc));
		})),
		h("p", {class: "pop__note"}, "Day or night follows the whole site. Camp still turns the board to night, in your theme's colours.")];
}
