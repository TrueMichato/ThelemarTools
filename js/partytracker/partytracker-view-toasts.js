/**
 * Party Tracker toasts: short notices in the shell's `#pt-toasts` region, with an optional Undo.
 * Each lasts 6 s (paused while hovered or focused); at most three are shown.
 */
import {h, icon} from "./partytracker-dom.js";

export const TOAST_MS = 6000;
export const TOAST_MAX = 3;

/**
 * @param {object} o
 * @param {HTMLElement} o.mount The `#pt-toasts` region.
 * @param {number} [o.duration]
 */
export function createToasts ({mount, duration = TOAST_MS}) {
	const live = new Set();

	const dismiss = (el) => {
		if (!el.isConnected) return;
		clearTimeout(el._ptTimer);
		live.delete(el);
		const hadFocus = el.contains(el.ownerDocument.activeElement);
		el.remove();
		if (hadFocus) el._ptReturn?.focus?.();
	};

	/**
	 * @param {object} t
	 * @param {string} t.msg
	 * @param {string} [t.sub]
	 * @param {"info"|"warn"|"error"|"ok"} [t.kind]
	 * @param {Function} [t.onUndo] Shows an Undo button; the toast closes when it is pressed.
	 * @returns {HTMLElement}
	 */
	const show = ({msg, sub, kind = "info", onUndo} = {}) => {
		const el = h("div", {class: `toast toast--${kind}`, role: kind === "error" ? "alert" : "status"},
			h("span", {class: "toast__t"}, msg, sub ? h("small", {}, sub) : null),
			onUndo ? h("button", {
				type: "button",
				class: "btn btn--sm",
				"data-t": "undo",
				onclick: () => {
					if (!live.has(el)) return;
					dismiss(el);
					onUndo();
				},
			}, "Undo") : null,
			h("button", {type: "button", class: "btn btn--ghost btn--icon btn--sm", "data-t": "x", "aria-label": "Dismiss", onclick: () => dismiss(el)}, icon("x")));
		el._ptReturn = mount.ownerDocument.activeElement;
		const arm = () => { clearTimeout(el._ptTimer); el._ptTimer = setTimeout(() => dismiss(el), duration); };
		const hold = () => clearTimeout(el._ptTimer);
		el.addEventListener("mouseenter", hold);
		el.addEventListener("mouseleave", () => { if (!el.contains(el.ownerDocument.activeElement)) arm(); });
		el.addEventListener("focusin", hold);
		el.addEventListener("focusout", (evt) => { if (!el.contains(evt.relatedTarget) && !el.matches(":hover")) arm(); });
		mount.append(el);
		live.add(el);
		while (live.size > TOAST_MAX) dismiss(live.values().next().value);
		arm();
		return el;
	};

	return {show, dismiss, clear: () => [...live].forEach(dismiss), count: () => live.size};
}
