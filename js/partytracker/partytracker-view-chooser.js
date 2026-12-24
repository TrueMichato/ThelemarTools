/**
 * The migration chooser: when the DM Screen save holds several Party Tracker panels with different parties, the DM
 * picks which one to bring over. A promise-returning modal dialog (focus trapped, Escape declines).
 */
import {h, icon} from "./partytracker-dom.js";
import {cssEscape} from "./partytracker-morph.js";

/**
 * @param {object} o
 * @param {HTMLElement} o.root `#pt-root` (the dialog lives inside it, so it picks up the theme).
 * @param {Array<{id: string, label: string, names: string[], count: number}>} o.candidates
 * @param {string} [o.title]
 * @param {string} [o.intro]
 * @param {string} [o.declineLabel]
 * @param {AbortSignal} [o.signal] Losing the editor cancels the prompt, not a recorded decline.
 * @returns {Promise<object|null>} The chosen candidate, or null.
 */
export function chooseParty ({root, candidates, signal, title = "Which party should the Party Tracker use?", intro = "Your DM Screen has more than one Party Tracker panel. Pick the party to bring to this page; the DM Screen itself is not changed.", declineLabel = "Start empty"}) {
	const doc = root.ownerDocument;
	const opener = doc.activeElement;
	return new Promise((resolve, reject) => {
		signal?.throwIfAborted();
		let picked = candidates[0]?.id ?? null;
		const titleId = "pt-chooser-title";
		const list = h("div", {class: "dlg__list", role: "radiogroup", "aria-labelledby": titleId});
		const go = h("button", {type: "button", class: "btn btn--primary", "data-fk": "chooser-go"}, "Use this party");
		const no = h("button", {type: "button", class: "btn btn--ghost", "data-fk": "chooser-no"}, declineLabel);
		const dlg = h("div", {class: "dlg", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, id: "pt-chooser"},
			h("div", {class: "dlg__head"},
				h("h2", {id: titleId}, title),
				h("button", {type: "button", class: "btn btn--ghost btn--icon btn--sm", "aria-label": "Close", "data-t": "x", onclick: () => finish(null)}, icon("x"))),
			h("p", {class: "dlg__intro"}, intro),
			list,
			h("div", {class: "dlg__foot"}, no, go));
		const scrim = h("div", {class: "dlg-scrim"}, dlg);

		const renderList = () => {
			list.replaceChildren(...candidates.map((c) => {
				const on = c.id === picked;
				const names = (c.names || []).filter(Boolean);
				return h("button", {
					type: "button",
					role: "radio",
					class: "dlg__opt",
					"aria-checked": String(on),
					tabindex: on ? "0" : "-1",
					"data-id": c.id,
					onclick: () => { picked = c.id; renderList(); list.querySelector(`[data-id="${cssEscape(c.id)}"]`)?.focus(); },
					ondblclick: () => { picked = c.id; finish(c); },
				},
				h("span", {class: "dlg__ck"}, icon("check")),
				h("span", {class: "dlg__opt-t"},
					h("b", {}, c.label || "Party"),
					h("small", {}, `${c.count} character${c.count === 1 ? "" : "s"}${names.length ? ` · ${names.slice(0, 6).join(", ")}${names.length > 6 ? ", …" : ""}` : ""}`)));
			}));
		};

		const abort = () => finish(null);
		const finish = (val) => {
			signal?.removeEventListener("abort", abort);
			scrim.remove();
			doc.removeEventListener("keydown", onKey, true);
			if (signal?.aborted) { reject(signal.reason); return; }
			if (opener?.isConnected) opener.focus?.();
			resolve(val);
		};

		const onKey = (evt) => {
			if (evt.key === "Escape") { evt.preventDefault(); evt.stopPropagation(); finish(null); return; }
			if (evt.key === "Tab") {
				const f = [...dlg.querySelectorAll("button:not([disabled])")].filter(b => b.getAttribute("tabindex") !== "-1");
				const i = f.indexOf(doc.activeElement);
				if (evt.shiftKey && i <= 0) { evt.preventDefault(); f[f.length - 1].focus(); } else if (!evt.shiftKey && i === f.length - 1) { evt.preventDefault(); f[0].focus(); }
				return;
			}
			if (list.contains(doc.activeElement) && ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(evt.key)) {
				evt.preventDefault();
				const ids = candidates.map(c => c.id);
				let i = ids.indexOf(picked);
				if (evt.key === "Home") i = 0;
				else if (evt.key === "End") i = ids.length - 1;
				else i = (i + (evt.key === "ArrowDown" || evt.key === "ArrowRight" ? 1 : -1) + ids.length) % ids.length;
				picked = ids[i];
				renderList();
				list.querySelector(`[data-id="${cssEscape(picked)}"]`)?.focus();
			}
		};

		go.addEventListener("click", () => finish(candidates.find(c => c.id === picked) || null));
		no.addEventListener("click", () => finish(null));
		scrim.addEventListener("mousedown", (evt) => { if (evt.target === scrim) evt.preventDefault(); });
		signal?.addEventListener("abort", abort);
		doc.addEventListener("keydown", onKey, true);
		renderList();
		root.append(scrim);
		(list.querySelector("[aria-checked='true']") || go).focus();
	});
}
