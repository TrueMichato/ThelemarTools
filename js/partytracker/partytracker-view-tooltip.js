/**
 * Party Tracker — the small tooltip for `[data-tip-text]` (plain text) and `[data-tip="more:<id>"]` (the hidden
 * chips behind a "+N" chip). Shows after a short delay on hover, or on keyboard focus (`:focus-visible` only),
 * centred below its target and flipped above near the bottom of the window. Scrolling hides it.
 */
import {esc} from "./partytracker-dom.js";
import {getCharExhaustion} from "./partytracker-engine.js";
import {CONDITION_RULES, EXH_CHIP, chipItems, signed, splitChips} from "./partytracker-view-columns.js";

const SHOW_MS = 150;

export function createTooltip ({root, store}) {
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	const tip = doc.createElement("div");
	tip.className = "tip";
	tip.id = "pt-tip";
	tip.setAttribute("role", "tooltip");
	tip.hidden = true;
	root.append(tip);

	let tipFor = null;
	let timer = 0;

	const content = (el) => {
		if (el.dataset.tipText) return {html: esc(el.dataset.tipText), plain: true};
		const [kind, id, max] = (el.dataset.tip || "").split(":");
		const c = kind === "more" && store.getCharacter(id);
		if (!c) return null;
		const {rest} = splitChips(chipItems(c), Number(max) || undefined);
		const ex = getCharExhaustion(c, store.getSettings());
		const li = rest.map(x => (x.name === EXH_CHIP
			? `<li class="is-on">Exhaustion ${c.exhaustionLevel}${ex.d20Penalty ? ` (${signed(ex.d20Penalty).replace("-", "−")} d20)` : ""}</li>`
			: `<li><b>${esc(x.name)}</b> · ${esc(CONDITION_RULES[x.name] || "")}</li>`)).join("");
		return {html: `<div class="tip__h">${rest.length} more<small>click to manage</small></div><ul>${li}</ul>`};
	};

	const position = () => {
		if (!tipFor) return;
		if (!tipFor.isConnected) { hide(); return; }
		const r = tipFor.getBoundingClientRect();
		const w = tip.offsetWidth;
		const h = tip.offsetHeight;
		let top = r.bottom + 8;
		let dy = "4px";
		if (top + h > win.innerHeight - 72) { top = r.top - h - 8; dy = "-4px"; }
		tip.style.left = `${Math.round(Math.max(12, Math.min(r.left + r.width / 2 - w / 2, win.innerWidth - w - 12)))}px`;
		tip.style.top = `${Math.round(Math.max(12, top))}px`;
		tip.style.setProperty("--tip-dy", dy);
	};

	const show = (el) => {
		const c = content(el);
		if (!c) return;
		tipFor = el;
		tip.innerHTML = c.html;
		tip.classList.toggle("tip--plain", !!c.plain);
		tip.hidden = false;
		if (!el.hasAttribute("aria-label")) el.setAttribute("aria-describedby", tip.id);
		position();
	};

	function hide () {
		win.clearTimeout(timer);
		timer = 0;
		if (tipFor?.getAttribute("aria-describedby") === tip.id) tipFor.removeAttribute("aria-describedby");
		tipFor = null;
		tip.hidden = true;
	}

	const queue = (el) => {
		win.clearTimeout(timer);
		if (tipFor === el) return;
		if (tipFor) hide();
		timer = win.setTimeout(() => { timer = 0; if (el.isConnected) show(el); }, SHOW_MS);
	};

	const target = t => t?.closest?.("[data-tip], [data-tip-text]");
	const inRoot = el => el && root.contains(el);

	const onOver = (evt) => {
		if (evt.target.closest?.("[data-hw]")) { if (tipFor || timer) hide(); return; }
		const el = target(evt.target);
		if (inRoot(el)) queue(el);
		else if ((tipFor || timer) && !tip.contains(evt.target)) hide();
	};
	const onFocusIn = (evt) => {
		const el = target(evt.target);
		let visible = false;
		try { visible = el?.matches(":focus-visible"); } catch { visible = true; }
		if (inRoot(el) && el === evt.target && visible) queue(el);
		else if (tipFor || timer) hide();
	};
	const onFocusOut = (evt) => { if (evt.target === tipFor) hide(); };
	const onScroll = () => { if (tipFor || timer) hide(); };
	const onDown = () => { if (tipFor || timer) hide(); };

	root.addEventListener("mouseover", onOver);
	root.addEventListener("mouseleave", onScroll);
	root.addEventListener("focusin", onFocusIn);
	root.addEventListener("focusout", onFocusOut);
	root.addEventListener("pointerdown", onDown);
	win.addEventListener("scroll", onScroll, {capture: true, passive: true});

	return {
		el: tip,
		hide,
		isOpen: () => !!tipFor,
		/** Escape: close the tooltip if one is showing. */
		handleEscape: () => { if (!tipFor) return false; hide(); return true; },
		destroy: () => {
			hide();
			win.removeEventListener("scroll", onScroll, {capture: true});
			tip.remove();
		},
	};
}
