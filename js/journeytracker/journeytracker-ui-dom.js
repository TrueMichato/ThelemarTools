/**
 * The Journey Tracker's one DOM builder, `h(tag, attrs, ...kids)`.
 *
 * The page re-renders whole regions from engine state many times a minute, so it builds plain trees with a
 * hyperscript helper rather than `ee` templates (the Encounter Workspace cockpit makes the same choice in its dom.js).
 * Safety: every string child becomes a text node, and attributes go through setAttribute — user text (hero names,
 * notes, area names) is never parsed as HTML.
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
		else if (k.startsWith("on") && typeof v === "function") {
			el.addEventListener(k.slice(2).toLowerCase(), ev => {
				// A queued event on a previous render must never call an action on the replacement engine.
				if (el.isConnected && !el.disabled) v(ev);
			});
		} else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
		else if (k === "style") el.style.cssText = v;
		else if (v === true) el.setAttribute(k, "");
		else el.setAttribute(k, v);
	}
	for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
	return el;
};
