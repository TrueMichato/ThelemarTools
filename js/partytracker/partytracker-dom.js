/**
 * The Party Tracker's DOM builder `h(tag, attrs, ...kids)` and its line icons.
 *
 * The same small hyperscript helper as the Journey Tracker's (journeytracker-ui-dom.js), kept per page so neither page
 * imports the other. Safety: string children become text nodes and attributes go through setAttribute, so player text
 * (names, notes) is never parsed as HTML.
 *
 * - `class` sets className; `on<event>` adds a listener; `style` takes an object (assigned) or a string (cssText).
 * - `true` sets an empty attribute; `null`, `undefined` and `false` skip it.
 * - Children are flattened; `null`/`false` children are dropped; nodes are appended as-is.
 */
export const h = (tag, attrs = {}, ...kids) => {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k === "class") el.className = v;
		else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
		else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
		else if (k === "style") el.style.cssText = v;
		else if (v === true) el.setAttribute(k, "");
		else el.setAttribute(k, v);
	}
	for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
	return el;
};

/** 24×24 stroke icons (the mockup's set); constant markup only, never user text. */
export const ICONS = Object.freeze({
	plus: `<path d="M12 5v14M5 12h14"/>`,
	x: `<path d="M18 6 6 18M6 6l12 12"/>`,
	sliders: `<path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="17" r="2"/>`,
	alert: `<path d="M12 4 2.5 20h19L12 4z"/><path d="M12 10v4.5M12 17.4v.1"/>`,
	help: `<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.7.3-1.2.9-1.2 1.6v.4M12 17.3v.1"/>`,
	upload: `<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 20h14"/>`,
	check: `<path d="m5 12.5 4.5 4.5L19 7.5"/>`,
	minus: `<path d="M5 12h14"/>`,
	search: `<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>`,
	sort: `<path d="m8 9.5 4-4 4 4M8 14.5l4 4 4-4"/>`,
	up: `<path d="m7 14 5-5 5 5"/>`,
	down: `<path d="m7 10 5 5 5-5"/>`,
	trash: `<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13"/>`,
	heart: `<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>`,
	fly: `<path d="M20 4C11 4 6 9 5 20"/><path d="M5 20c7-1 12-6 15-16M9 14h5M11 10h6"/>`,
	swim: `<path d="M3 10c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0M3 16c2-1.6 4-1.6 6 0s4 1.6 6 0 4-1.6 6 0"/>`,
	climb: `<path d="M3 19 9.5 8l4 6 2.5-3.5L21 19z"/>`,
	burrow: `<path d="M3 17h18M12 4v9M8.5 9.5 12 13l3.5-3.5"/>`,
	locate: `<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>`,
	popout: `<path d="M14 4h6v6M20 4l-8 8"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>`,
	pin: `<path d="M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7"/>`,
});

export const icon = (name) => {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("class", "ic");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.innerHTML = ICONS[name] || "";
	return svg;
};

/** The same icon as markup, for the template-rendered views (constant markup only). */
export const iconHtml = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;

/** Escape text for HTML templates (element content and quoted attribute values). */
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"}[ch]));
