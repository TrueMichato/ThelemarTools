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
});

export const icon = (name) => {
	const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("class", "ic");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.innerHTML = ICONS[name] || "";
	return svg;
};
