/**
 * The rules half of the Party Tracker's Settings panel: TGTT (Thelemar) homebrew and its sub-rules, the exhaustion
 * variant, and the party import buttons. The shell owns the panel and its theme picker; this appends to its body.
 *
 * Every control writes through `store.setSettings` and is then synced in place from the store's `settings` event —
 * nothing is rebuilt, so focus and scroll stay where they were (the old DM Screen panel rebuilt itself on every
 * settings change and lost both).
 */
import {h, icon} from "./partytracker-dom.js";
import {EXHAUSTION_VARIANTS, TGTT_SUB_OPTIONS} from "./partytracker-shell.js";
import {isTgttOn, normalizeExhaustionRules, getMaxExhaustion} from "./partytracker-engine.js";

const sw = ({id, label, desc, onToggle}) => {
	const btn = h("button", {type: "button", class: "switch", role: "switch", "aria-checked": "false", "aria-labelledby": `${id}-l`, "aria-describedby": `${id}-d`, "data-setting": id, onclick: () => onToggle(btn.getAttribute("aria-checked") !== "true")},
		h("span", {class: "switch__track", "aria-hidden": "true"}));
	const row = h("div", {class: "set-row"},
		h("span", {class: "set-row__t"}, h("b", {id: `${id}-l`}, label), h("span", {id: `${id}-d`}, desc)),
		btn);
	return {row, btn};
};

/**
 * @param {object} o
 * @param {import("./partytracker-store.js").PartyTrackerStore} o.store
 * @param {HTMLElement} o.mount The Settings body (`#pt-settings-body`).
 * @param {() => boolean} [o.canEdit] Whether the page is accepting party edits.
 * @param {(file: File) => unknown} [o.onImportFile]
 * @param {() => unknown} [o.onImportDmScreen]
 * @returns {{sync(): void, destroy(): void, el: HTMLElement[]}}
 */
export function mountSettings ({store, mount, onImportFile = null, onImportDmScreen = null, canEdit = () => store.canEdit}) {
	const set = patch => { if (canEdit()) store.setSettings(patch); };

	const master = sw({id: "pt-set-tgtt", label: "Use TGTT rules", desc: "Thelemar skills, Combat Method DC, combat traditions and the rules below", onToggle: on => set({enableTgtt: on})});
	const subs = TGTT_SUB_OPTIONS.map(o => ({...o, ...sw({id: `pt-set-${o.id}`, label: o.label, desc: o.desc, onToggle: on => set({[o.key]: on})})}));
	const tgtt = h("section", {class: "dr__sec", "data-settings-section": "tgtt"},
		h("h3", {}, "Thelemar (TGTT) homebrew"),
		master.row,
		h("div", {class: "set-sub", role: "group", "aria-label": "TGTT rules"}, subs.map(s => s.row)));

	const select = h("select", {class: "sel", id: "pt-set-exhaustion", "aria-describedby": "pt-set-exhaustion-d", onchange: () => set({exhaustionRules: select.value})},
		EXHAUSTION_VARIANTS.map(v => h("option", {value: v.id}, v.label)));
	const exhHint = h("p", {class: "hint", id: "pt-set-exhaustion-d"});
	const exh = h("section", {class: "dr__sec", "data-settings-section": "exhaustion"},
		h("h3", {}, "Exhaustion"),
		h("div", {class: "fld"}, h("label", {for: "pt-set-exhaustion"}, "Rules variant"), select),
		exhHint);

	const file = h("input", {type: "file",
		accept: ".json,application/json",
		class: "pt-sr-only",
		id: "pt-set-import-file",
		tabindex: "-1",
		onchange: () => {
			const f = file.files?.[0];
			file.value = "";
			if (f) onImportFile?.(f);
		}});
	const party = h("section", {class: "dr__sec", "data-settings-section": "party"},
		h("h3", {}, "Party"),
		h("div", {class: "set-actions"},
			h("button", {type: "button", class: "btn", "data-setting": "import-file", onclick: () => file.click()}, icon("upload"), "Import from Character Sheet (JSON)"),
			onImportDmScreen ? h("button", {type: "button", class: "btn btn--ghost", "data-setting": "import-dm", onclick: () => onImportDmScreen()}, "Import from the DM Screen") : null,
			file),
		h("p", {class: "hint"}, "You can also drop a Character Sheet export anywhere on the page. A character who's already here is updated, keeping their notes and bonuses."));

	const sections = [tgtt, exh, party];
	mount.append(...sections);

	const sync = () => {
		const s = store.getSettings();
		const on = isTgttOn(s);
		const editable = canEdit();
		master.btn.disabled = select.disabled = !editable;
		party.querySelectorAll("input, button").forEach(el => { el.disabled = !editable; });
		master.btn.setAttribute("aria-checked", String(on));
		subs.forEach((o) => {
			o.btn.setAttribute("aria-checked", String(!!s[o.key]));
			o.btn.disabled = !on || !editable;
			o.row.classList.toggle("is-off", !on);
		});
		const v = normalizeExhaustionRules(s.exhaustionRules);
		if (select.value !== v) select.value = v;
		exhHint.textContent = `Characters can take up to ${getMaxExhaustion(s)} levels. Switching variant leaves every character's current level as it is.`;
	};
	sync();

	const unsub = store.addChangeListener((evt) => {
		if (evt.type === "settings" || evt.type === "load" || evt.type === "undo") sync();
	});

	return {
		el: sections,
		sync,
		destroy: () => {
			unsub();
			sections.forEach(s => s.remove());
		},
	};
}
