/**
 * Party Tracker — the conditions popover: a filterable list of conditions and statuses, toggled on and off for
 * one character, with an exhaustion stepper in the footer. Opened from a row's "+" chip, its "+N" overflow chip
 * or the C key. Non-modal: clicks elsewhere and focus leaving it close it; Escape returns focus to the "+" chip.
 */
import {iconHtml as icon, esc} from "./partytracker-dom.js";
import {getMaxExhaustion} from "./partytracker-engine.js";
import {CONDITIONS, CONDITIONS_MORE, CONDITION_RULES} from "./partytracker-view-columns.js";

/** The rules source a new standard condition is stored with: 2014 rules → PHB, otherwise XPHB. */
export const conditionSource = (name, settings) => {
	if (!CONDITIONS.includes(name)) return null;
	return settings?.exhaustionRules === "standard" ? "PHB" : "XPHB";
};

/**
 * @param {object} o
 * @param {HTMLElement} o.root  #pt-root; the popover is appended here so it inherits the theme.
 * @param {object} o.store
 * @param {object} o.table      The table view (anchor lookup, aria-expanded, focus return).
 */
export function createConditionsPopover ({root, store, table}) {
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	const pop = doc.createElement("div");
	pop.className = "pop";
	pop.id = "pt-pop";
	pop.hidden = true;
	pop.setAttribute("role", "dialog");
	pop.setAttribute("aria-modal", "false");
	pop.setAttribute("aria-labelledby", "pt-pop-title");
	pop.innerHTML = `<div class="pop__head"><span class="pop__title" id="pt-pop-title"></span>
		<div class="pop__search"><label class="pt-sr-only" for="pt-pop-q">Filter conditions</label>${icon("search")}<input id="pt-pop-q" type="search" autocomplete="off" placeholder="Filter conditions"></div></div>
		<div class="pop__list" role="group" aria-label="Conditions"></div>
		<div class="pop__foot"><span class="lbl" id="pt-pop-exh-l">Exhaustion</span><span class="mini-step" role="group" aria-labelledby="pt-pop-exh-l">
			<button type="button" data-exh="-1" aria-label="Lower exhaustion">${icon("minus")}</button><output class="pt-num" aria-live="polite"></output><button type="button" data-exh="1" aria-label="Raise exhaustion">${icon("plus")}</button></span></div>`;
	root.append(pop);
	const title = pop.querySelector(".pop__title");
	const input = pop.querySelector("input");
	const list = pop.querySelector(".pop__list");
	const out = pop.querySelector("output");
	const [exhDown, exhUp] = pop.querySelectorAll("[data-exh]");

	let charId = null;

	const items = () => {
		const qs = input.value.trim().toLowerCase();
		const match = n => !qs || n.toLowerCase().includes(qs) || (CONDITION_RULES[n] || "").toLowerCase().includes(qs);
		return [["Conditions", CONDITIONS.filter(match)], ["More statuses", CONDITIONS_MORE.filter(match)]];
	};

	const render = () => {
		const c = charId && store.getCharacter(charId);
		if (!c) { close(false); return; }
		title.textContent = `Conditions · ${c.name || "Unnamed"}`;
		const has = new Set((c.conditions || []).map(x => x.name.toLowerCase()));
		const secs = items().filter(([, names]) => names.length);
		const focusName = doc.activeElement?.closest?.(".pi")?.dataset.name;
		list.innerHTML = secs.length
			? secs.map(([lbl, names]) => `<div class="pop__sec">${lbl}</div>${names.map(n =>
				`<button type="button" class="pi" data-name="${esc(n)}" aria-pressed="${has.has(n.toLowerCase())}"><span class="pi__ck" aria-hidden="true">${icon("check")}</span><span class="pi__n">${esc(n)}</span><span class="pi__r">${esc(CONDITION_RULES[n] || "")}</span></button>`).join("")}`).join("")
			: `<div class="pop__empty">No condition matches “${esc(input.value.trim())}”</div>`;
		if (focusName) list.querySelector(`.pi[data-name="${CSS.escape(focusName)}"]`)?.focus();
		const max = getMaxExhaustion(store.getSettings());
		const lvl = c.exhaustionLevel || 0;
		out.textContent = `${lvl} / ${max}`;
		exhDown.disabled = lvl <= 0;
		exhUp.disabled = lvl >= max;
	};

	const position = () => {
		if (pop.hidden || !charId) return;
		const anchor = table.getConditionsAnchor(charId);
		if (!anchor) { close(false); return; }
		const r = anchor.getBoundingClientRect();
		const w = pop.offsetWidth;
		const h = pop.offsetHeight;
		const left = Math.max(12, Math.min(r.left, win.innerWidth - w - 12));
		let top = r.bottom + 6;
		if (top + h > win.innerHeight - 72 && r.top - h - 6 > 12) top = r.top - h - 6;
		pop.style.left = `${Math.round(left)}px`;
		pop.style.top = `${Math.round(top)}px`;
	};

	const toggle = (name) => {
		const c = store.getCharacter(charId);
		if (!c) return;
		const on = (c.conditions || []).some(x => x.name.toLowerCase() === name.toLowerCase());
		if (on) {
			if (store.removeCondition(charId, name)) table.offerUndo();
		} else store.addCondition(charId, {name, source: conditionSource(name, store.getSettings())});
	};

	function open (id) {
		if (charId === id && !pop.hidden) { close(true); return; }
		charId = id;
		input.value = "";
		pop.hidden = false;
		render();
		position();
		table.setConditionsOpen(id);
		input.focus({preventScroll: true});
	}

	function close (refocus = true) {
		if (pop.hidden) return false;
		const id = charId;
		pop.hidden = true;
		charId = null;
		table.setConditionsOpen(null);
		if (refocus && id) table.focusConditionsButton(id);
		return true;
	}

	pop.addEventListener("click", (evt) => {
		const pi = evt.target.closest(".pi");
		if (pi) { toggle(pi.dataset.name); return; }
		const st = evt.target.closest("[data-exh]");
		if (st && charId) {
			const c = store.getCharacter(charId);
			store.setExhaustion(charId, (c?.exhaustionLevel || 0) + Number(st.dataset.exh));
		}
	});
	input.addEventListener("input", render);
	pop.addEventListener("keydown", (evt) => {
		if (evt.key === "Escape") { evt.preventDefault(); evt.stopPropagation(); close(true); return; }
		const pis = [...list.querySelectorAll(".pi")];
		const i = pis.indexOf(doc.activeElement);
		if (evt.target === input && evt.key === "Enter") { evt.preventDefault(); if (pis[0]) toggle(pis[0].dataset.name); return; }
		if (evt.target === input && evt.key === "ArrowDown") { evt.preventDefault(); pis[0]?.focus(); return; }
		if (i < 0) return;
		const go = n => { evt.preventDefault(); if (n < 0) input.focus(); else pis[Math.min(pis.length - 1, n)]?.focus(); };
		if (evt.key === "ArrowDown") go(i + 1);
		else if (evt.key === "ArrowUp") go(i - 1);
		else if (evt.key === "Home") go(0);
		else if (evt.key === "End") go(pis.length - 1);
		else if (evt.key.length === 1 && !evt.ctrlKey && !evt.metaKey && !evt.altKey && evt.key !== " ") {
			// Typing on a list item jumps to the filter.
			input.focus();
		}
	});
	pop.addEventListener("focusout", (evt) => {
		const to = evt.relatedTarget;
		if (!to || pop.contains(to)) return;
		if (to.closest?.("[data-act='cond-add'], [data-act='cond-more']")) return;
		close(false);
	});
	const onDocDown = (evt) => {
		if (pop.hidden || pop.contains(evt.target)) return;
		if (evt.target.closest?.("[data-act='cond-add'], [data-act='cond-more']")) return;
		close(false);
	};
	doc.addEventListener("mousedown", onDocDown, true);
	win.addEventListener("resize", position);
	table.el.addEventListener("scroll", position, {passive: true});
	const offStore = store.addChangeListener(() => { if (!pop.hidden) { render(); position(); } });

	return {
		el: pop,
		open,
		close,
		isOpen: () => !pop.hidden,
		getCharacterId: () => charId,
		destroy: () => {
			offStore?.();
			doc.removeEventListener("mousedown", onDocDown, true);
			win.removeEventListener("resize", position);
			pop.remove();
		},
	};
}
