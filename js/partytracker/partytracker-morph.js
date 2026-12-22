/**
 * A small keyed DOM morph for the Party Tracker's template-rendered views.
 *
 * Views render their whole area to markup, then `morph` patches the live DOM to match it: elements are reused
 * and updated in place, so the focused control, an input's caret, scroll positions and CSS transitions (HP bars,
 * the HP ring) all survive a re-render. Children are matched by key — `data-key`, else `data-fk` — and otherwise
 * by position and tag.
 *
 * Rules:
 * - Attributes are synced (added, changed, removed).
 * - `input` / `textarea` values come from their `value` attribute, but a focused field keeps what the user typed.
 * - `data-morph-keep` on a live element leaves its children alone (content owned by someone else).
 * - `onText(el, before, after)` is called when the text of an element marked `data-tick` changes, for number
 *   tick animations.
 */

const keyOf = (n) => (n.nodeType === 1 ? (n.getAttribute("data-key") || n.getAttribute("data-fk") || null) : null);

const isSameKind = (a, b) => a.nodeType === b.nodeType && (a.nodeType !== 1 || a.tagName === b.tagName);

function syncAttrs (from, to) {
	for (const {name} of [...from.attributes]) {
		if (!to.hasAttribute(name)) from.removeAttribute(name);
	}
	for (const {name, value} of [...to.attributes]) {
		if (from.getAttribute(name) !== value) from.setAttribute(name, value);
	}
}

function patch (from, to, opts) {
	if (from.nodeType !== 1) {
		if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
		return;
	}
	const tickBefore = from.hasAttribute("data-tick") ? from.textContent : null;
	syncAttrs(from, to);
	if (from.tagName === "INPUT" || from.tagName === "TEXTAREA") {
		const v = to.getAttribute("value") ?? "";
		if (from.ownerDocument.activeElement !== from && from.value !== v) from.value = v;
		if (from.type === "checkbox" || from.type === "radio") from.checked = to.hasAttribute("checked");
		return;
	}
	if (from.hasAttribute("data-morph-keep")) return;
	morphChildren(from, to, opts);
	if (tickBefore != null && tickBefore !== from.textContent) opts.onText?.(from, tickBefore, from.textContent);
}

/** Patch `from`'s children to match `to`'s. `to` is consumed (its unmatched nodes are moved into `from`). */
export function morphChildren (from, to, opts = {}) {
	const keyed = new Map();
	for (const n of from.childNodes) {
		const k = keyOf(n);
		if (k != null && !keyed.has(k)) keyed.set(k, n);
	}
	let cur = from.firstChild;
	for (const next of [...to.childNodes]) {
		const k = keyOf(next);
		let match = null;
		if (k != null) {
			const cand = keyed.get(k);
			if (cand && isSameKind(cand, next)) match = cand;
		} else if (cur && keyOf(cur) == null && isSameKind(cur, next)) {
			match = cur;
		}

		if (match) {
			if (k != null) keyed.delete(k);
			if (match === cur) cur = cur.nextSibling;
			else from.insertBefore(match, cur);
			patch(match, next, opts);
		} else {
			from.insertBefore(next, cur);
		}
	}
	while (cur) {
		const n = cur.nextSibling;
		cur.remove();
		cur = n;
	}
}

/**
 * Render `html` into `root`'s children, patching in place. If the focused element was still lost (it was removed
 * or re-parented), focus is restored by its `data-fk`, falling back to `fallbackFk`.
 */
export function morphHtml (root, html, {onText, fallbackFk = null} = {}) {
	const doc = root.ownerDocument;
	const tpl = doc.createElement("template");
	tpl.innerHTML = html;
	const active = doc.activeElement;
	const hadFocus = active && active !== doc.body && root.contains(active);
	const fk = hadFocus ? active.getAttribute("data-fk") : null;
	const sel = hadFocus && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")
		? {start: active.selectionStart, end: active.selectionEnd, value: active.value} : null;

	morphChildren(root, tpl.content, {onText});

	if (!hadFocus || doc.activeElement === active) return;
	const target = (fk && root.querySelector(`[data-fk="${cssEscape(fk)}"]`))
		|| (fallbackFk && root.querySelector(`[data-fk="${cssEscape(fallbackFk)}"]`));
	if (!target) return;
	target.focus({preventScroll: true});
	if (sel && target.tagName === active.tagName) {
		target.value = sel.value;
		try { target.setSelectionRange(sel.start, sel.end); } catch { /* not a text field */ }
	}
}

export const cssEscape = (s) => (globalThis.CSS?.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"));
