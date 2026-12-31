/**
 * The Party Tracker page shell: header, mount points, empty state, Settings overlay, help panel and page keys.
 *
 * The shell owns no party data. Later phases render into its mount points and feed it a summary:
 *   - `shell.setSummary({count, avgLevel, down})` updates the header and swaps the empty state for the table;
 *   - `shell.onLensChange(fn)` reports lens switches (keys 1–5 or the header tabs);
 *   - `actions` passed to `createShell` enable the Add / Import buttons (they stay disabled until a handler exists).
 *
 * Settings is an overlay that floats over the table, so opening it never reflows the rows underneath. The theme picker
 * is a radio group with live previews; each preview carries its own `data-pt-theme`, so it is painted with that theme's
 * tokens whatever the page's own theme is.
 */
import {h, icon} from "./partytracker-dom.js";

export const LENSES = Object.freeze([
	Object.freeze({id: "combat", label: "Combat", key: "1"}),
	Object.freeze({id: "exploration", label: "Exploration", key: "2"}),
	Object.freeze({id: "social", label: "Social", key: "3"}),
	Object.freeze({id: "travel", label: "Travel", key: "4"}),
	Object.freeze({id: "skills", label: "Skills", key: "5"}),
]);
export const DEFAULT_LENS = "combat";
export const LENS_STORAGE_KEY = "partyTracker.lens";
export const HELP_SEEN_STORAGE_KEY = "partyTracker.helpSeen";

/** Element ids later phases render into. */
export const MOUNTS = Object.freeze({
	checkbar: "pt-checkbar",
	board: "pt-board",
	table: "pt-table",
	glance: "pt-glance",
	empty: "pt-empty",
	drawer: "pt-drawer",
	settings: "pt-settings",
	settingsBody: "pt-settings-body",
	help: "pt-help",
	toasts: "pt-toasts",
});

/** Exhaustion rule variants. Ids are the engine's `EXHAUSTION_RULES` values (and the roster contract's). */
export const EXHAUSTION_VARIANTS = Object.freeze([
	Object.freeze({id: "standard", label: "2014 · six levels, escalating effects"}),
	Object.freeze({id: "2024", label: "2024 · −2 per level to d20 tests"}),
	Object.freeze({id: "thelemar", label: "Thelemar · ten levels, −1 per level"}),
]);

/** The TGTT sub-rules. `key` is the settings field the store keeps (`thelemar_*`). */
export const TGTT_SUB_OPTIONS = Object.freeze([
	Object.freeze({id: "carry", key: "thelemar_carryWeight", label: "Might-based carrying", desc: "Carry capacity = passive Might × 10"}),
	Object.freeze({id: "jumping", key: "thelemar_jumping", label: "Athletics-based jumping", desc: "Jump distance scales with Athletics"}),
	Object.freeze({id: "linguistics", key: "thelemar_linguisticsBonus", label: "Languages boost Linguistics", desc: "+1 per known language beyond Common"}),
	Object.freeze({id: "criticalRolls", key: "thelemar_criticalRolls", label: "Critical checks", desc: "Natural 20 counts +5, natural 1 counts −5"}),
]);

export const HELP_TIPS = Object.freeze([
	"The party is one table. Press 1–5 (or use the tabs at the top) to swap the stat columns for Combat, Exploration, Social, Travel or Skills.",
	"One tab edits at a time. Other tabs show saved changes. Choose Take over editing to switch tabs after finishing any input in the editor.",
	"Click a name (or press E on a row) to edit that character in the side panel. Drop a Character Sheet export anywhere on the page to add someone, or to update them if they're already here.",
	"Settings holds the colour theme (with live previews) and the table's rules. Themes are saved on this device and follow the site's Day/Night mode.",
	"Press ? to open or close these tips, and Esc to close Settings or this panel.",
]);

/* ---------- Pure helpers (tested in test/jest/partytracker/PartyTrackerShell.test.js) ---------- */

export const isLens = (id) => LENSES.some(l => l.id === id);

/** The lens a bare key press selects, or null. */
export const lensForKey = (key) => LENSES.find(l => l.key === key)?.id ?? null;

/** True when keystrokes belong to a text field, so page shortcuts must not fire. */
export const isTypingTarget = (el) => {
	if (!el) return false;
	if (el.isContentEditable) return true;
	const tag = String(el.tagName || "").toUpperCase();
	if (tag === "TEXTAREA" || tag === "SELECT") return true;
	if (tag !== "INPUT") return false;
	return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset"].includes(String(el.type || "text").toLowerCase());
};

/** Header text for the party: `{count, countText, avgText}`; `avgText` is null when there is no one to average. */
export const summaryParts = ({count = 0, avgLevel = 0} = {}) => {
	const n = Math.max(0, Math.floor(Number(count) || 0));
	if (!n) return {count: 0, countText: "No characters", avgText: null};
	const avg = Number(avgLevel) || 0;
	return {
		count: n,
		countText: `${n} ${n === 1 ? "character" : "characters"}`,
		avgText: `avg level ${Number.isInteger(avg) ? avg : avg.toFixed(1)}`,
	};
};

/** Roving index for a radio group: arrows wrap, Home/End jump; null for any other key. */
export const nextRadioIndex = (key, index, length) => {
	if (!length) return null;
	switch (key) {
		case "ArrowRight":
		case "ArrowDown": return (index + 1) % length;
		case "ArrowLeft":
		case "ArrowUp": return (index - 1 + length) % length;
		case "Home": return 0;
		case "End": return length - 1;
		default: return null;
	}
};

const safeGet = (storage, key) => {
	try { return storage?.getItem(key) ?? null; } catch { return null; }
};
const safeSet = (storage, key, value) => {
	try { storage?.setItem(key, value); return true; } catch { return false; }
};

export const getStoredLens = (storage) => {
	const v = safeGet(storage, LENS_STORAGE_KEY);
	return isLens(v) ? v : DEFAULT_LENS;
};

/* ---------- The shell ---------- */

/**
 * Build the page inside `root` (#pt-root) and return its controller.
 * @param {object} opts
 * @param {HTMLElement} opts.root
 * @param {object} opts.themeModel  the page's `createPageThemeModel` binding
 * @param {ReadonlyArray<{id, name, desc}>} opts.themes
 * @param {Storage} [opts.storage]
 * @param {{onAdd?: Function, onImportFile?: Function, getEditToken?: Function, onImportDmScreen?: Function, onDownPill?: Function, onTakeOver?: Function, onRetry?: Function, onExport?: Function}} [opts.actions]
 */
export const createShell = ({root, themeModel, themes, storage = globalThis.localStorage, actions = {}}) => {
	const doc = root.ownerDocument;
	const app = root.querySelector("#pt-app") || root.appendChild(h("main", {id: "pt-app", tabindex: "-1", "aria-label": "Party Tracker"}));
	const lensListeners = new Set();
	let lens = getStoredLens(storage);
	let summary = {count: 0, avgLevel: 0, down: 0};

	/* Header */
	const meta = h("span", {class: "top__meta", id: "pt-meta", role: "status"});
	const downSlot = h("span", {class: "top__down", id: "pt-down"});
	const lensSeg = h("div", {class: "seg", id: "pt-lens", role: "group", "aria-label": "Lens: which stat columns to show"});
	const helpBtn = h("button", {type: "button", class: "btn btn--ghost btn--icon", id: "pt-help-btn", "aria-label": "Tips (?)", title: "Tips (?)", "aria-keyshortcuts": "?", "aria-expanded": "false", "aria-controls": MOUNTS.help, onclick: () => toggleHelp()}, icon("help"));
	const settingsBtn = h("button", {type: "button", class: "btn", id: "pt-settings-btn", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": MOUNTS.settings, onclick: evt => (isSettingsOpen() ? closeSettings() : openSettings(evt.currentTarget))}, icon("sliders"), "Settings");
	const addBtn = h("button", {type: "button", class: "btn btn--primary", id: "pt-add-btn", disabled: true, onclick: () => actions.onAdd?.()}, icon("plus"), "Add character");
	const header = h("header", {class: "top", id: "pt-top"},
		h("div", {class: "top__id"}, h("h1", {}, "Party"), meta, downSlot),
		h("span", {class: "top__spacer"}),
		lensSeg, helpBtn, settingsBtn, addBtn);

	const status = h("span", {id: "pt-status", role: "status", tabindex: "-1", "aria-atomic": "true"}, "Loading the party…");
	const controlButton = (key, label, action) => h("button", {type: "button", class: "btn btn--sm", "data-fk": key, hidden: true, onclick: action}, label);
	const takeOver = controlButton("takeover", "Take over editing", actions.onTakeOver);
	const retry = controlButton("retry", "Retry", actions.onRetry);
	const exportDraft = controlButton("export-draft", "Export draft", actions.onExport);
	const exportParty = controlButton("export-party", "Export party", actions.onExport);
	const hint = h("span", {id: "pt-hint", hidden: !!safeGet(storage, HELP_SEEN_STORAGE_KEY)}, "Choose a lens to compare the party. Press ? for Tips.");
	const controls = h("div", {class: "pt-control"}, status, takeOver, retry, exportDraft, hint);
	const lastRoster = h("section", {class: "empty", hidden: true});

	/* Board: table (Phase 4), glance band (Phase 6), empty state; edit drawer (Phase 7) beside it */
	const emptyState = buildEmpty(actions);
	const board = h("section", {class: "board", id: MOUNTS.board, "aria-label": "Party"},
		h("div", {class: "board__table", id: MOUNTS.table, hidden: true}),
		h("div", {class: "board__glance", id: MOUNTS.glance, hidden: true}),
		emptyState, lastRoster);
	const stage = h("div", {class: "stage", id: "pt-stage"}, board, h("aside", {class: "drawer", id: MOUNTS.drawer, hidden: true}));

	/* Settings overlay */
	const settingsBody = h("div", {class: "dr__body", id: MOUNTS.settingsBody});
	const settingsTitle = h("h2", {id: "pt-settings-title", tabindex: "-1"}, "Settings");
	const settings = h("aside", {class: "drawer drawer--overlay", id: MOUNTS.settings, role: "dialog", "aria-labelledby": "pt-settings-title", hidden: true},
		h("div", {class: "dr__head"},
			h("div", {}, settingsTitle, h("span", {class: "sub"}, "Table rules for this party")),
			h("button", {type: "button", class: "btn btn--ghost btn--icon", "aria-label": "Close panel (Esc)", title: "Close (Esc)", onclick: () => closeSettings()}, icon("x"))),
		settingsBody);
	const themeSection = buildThemeSection({themes, themeModel, root, storage});
	settingsBody.append(exportParty, themeSection.el);

	/* Help */
	const help = h("aside", {class: "coach", id: MOUNTS.help, "aria-labelledby": "pt-help-title", hidden: true},
		h("h2", {id: "pt-help-title"}, "How the Party Tracker works",
			h("button", {type: "button", class: "btn btn--ghost btn--icon btn--sm", "aria-label": "Close tips", onclick: () => toggleHelp(false)}, icon("x"))),
		h("ul", {}, HELP_TIPS.map(t => h("li", {}, t))),
		h("div", {class: "coach__foot"},
			h("span", {}, "Press ", h("kbd", {}, "?"), " to reopen"),
			h("button", {type: "button", class: "btn btn--sm", onclick: () => toggleHelp(false)}, "Got it")));

	app.replaceChildren(header, controls, h("div", {class: "checkbar-slot", id: MOUNTS.checkbar, hidden: true}), stage, settings, help,
		h("div", {class: "toasts", id: MOUNTS.toasts, role: "region", "aria-label": "Notifications", "aria-live": "polite"}));

	/* ---------- Lens ---------- */
	const renderLens = () => {
		lensSeg.replaceChildren(...LENSES.map(l => h("button", {
			type: "button",
			"data-lens": l.id,
			"aria-pressed": String(l.id === lens),
			"aria-keyshortcuts": l.key,
			onclick: () => setLens(l.id),
		}, l.label, " ", h("kbd", {}, l.key))));
		root.dataset.ptLens = lens;
	};
	const setLens = (id) => {
		if (!isLens(id) || id === lens) return;
		lens = id;
		safeSet(storage, LENS_STORAGE_KEY, id);
		renderLens();
		lensListeners.forEach(fn => fn(lens));
		root.dispatchEvent(new CustomEvent("pt:lens", {detail: {lens}}));
	};

	/* ---------- Summary ---------- */
	let hasPartyRead = false;
	const renderSummary = () => {
		const parts = summaryParts(summary);
		meta.replaceChildren(...[hasPartyRead ? parts.countText : "", parts.avgText ? h("span", {class: "avg"}, ` · ${parts.avgText}`) : null].filter(Boolean));
		const down = Math.max(0, Math.floor(Number(summary.down) || 0));
		downSlot.replaceChildren(down
			? h("button", {type: "button", class: "down-pill", onclick: () => actions.onDownPill?.()}, icon("alert"), `${down} down`)
			: "");
		const hasParty = parts.count > 0;
		const hasMembers = hasParty || summary.absent > 0;
		if (summary.absent > 0) meta.append(h("span", {class: "avg"}, ` · ${summary.absent} absent`));
		emptyState.hidden = !hasPartyRead || hasMembers;
		board.querySelector(`#${MOUNTS.table}`).hidden = !hasMembers;
		board.querySelector(`#${MOUNTS.glance}`).hidden = !hasParty;
		root.classList.toggle("is-empty", !hasMembers);
	};

	const setControl = ({phase, editable, status: state, message, hasRead, roster}) => {
		const {save, share, dirty, error} = state;
		const conflict = save === "conflict" || save === "notOwner";
		const failed = !!error && save !== "saved";
		const busy = phase === "loading" || phase === "requesting" || phase === "releasing";
		const viewing = phase === "viewer" || phase === "unavailable";
		root.dataset.ptRole = editable ? "editor" : busy ? phase : "viewer";
		if (hasPartyRead !== hasRead) {
			hasPartyRead = hasRead;
			renderSummary();
		}
		addBtn.disabled = !editable || !actions.onAdd;
		emptyState.querySelectorAll("button, input").forEach(el => { el.disabled = !editable; });
		emptyState.querySelector(".filebtn").classList.toggle("is-disabled", !editable);
		exportParty.hidden = !hasRead || !actions.onExport;
		exportParty.textContent = dirty ? "Export draft" : "Export party";
		exportDraft.hidden = !dirty || !failed || busy;
		const hideTakeOver = phase !== "viewer" || failed;
		const hideRetry = busy || conflict || (!failed && share !== "failed");
		if ((hideTakeOver && doc.activeElement === takeOver) || (hideRetry && doc.activeElement === retry)) status.focus({preventScroll: true});
		takeOver.hidden = hideTakeOver;
		retry.hidden = hideRetry;
		retry.textContent = dirty ? "Retry save" : share === "failed" ? "Retry sharing" : "Retry load";
		let text;
		if (phase === "loading") text = "Loading the party…";
		else if (phase === "releasing") text = "Saving before handing over editing…";
		else if (phase === "requesting") text = "View only · Waiting for the editing tab…";
		else if (dirty && failed) {
			text = conflict
				? "Not saved. The saved party changed. Export your draft before reloading."
				: "Not saved. Check browser storage, then retry or export your draft before closing this tab.";
		} else if (failed) text = `View only · ${error.message}${hasRead ? " Showing the last readable party." : ""}`;
		else if (viewing) text = `View only · ${message || "Follows saved edits"}`;
		else if (share === "failed") text = "Saved here, not shared. Other tools may be out of date. Check browser storage and retry sharing.";
		else if (save === "saving") text = "Editing · Saving here…";
		else if (save === "missing") text = "Editing in this tab";
		else text = `Editing · Saved here · ${share === "shared" ? "Shared roster up to date" : "Sharing…"}`;
		if (status.textContent !== text) status.textContent = text;
		controls.classList.toggle("is-error", !!error || phase === "unavailable");
		lastRoster.hidden = hasRead || !failed || !roster?.characters.length;
		if (!lastRoster.hidden) {
			lastRoster.replaceChildren(h("h2", {}, "Last shared roster"), h("p", {}, "This summary may be out of date."),
				...roster.characters.map(c => h("p", {}, `${c?.name || "Unnamed"}${c?.importStatus === "estimated" ? " · Estimated" : ""} · HP ${c?.hp?.current ?? "?"}/${c?.hp?.max ?? "?"}`)));
		}
	};

	/* ---------- Settings overlay ---------- */
	let settingsOpener = null;
	const isSettingsOpen = () => !settings.hidden;
	const placeOverlay = () => {
		// Sit just under the header (it scrolls with the site navbar), never over the navbar itself.
		const top = Math.max(16, Math.round(header.getBoundingClientRect().bottom + 8));
		root.style.setProperty("--pt-overlay-top", `${top}px`);
	};
	const openSettings = (opener = doc.activeElement) => {
		if (isSettingsOpen()) return;
		settingsOpener = opener;
		placeOverlay();
		settings.hidden = false;
		settingsBtn.setAttribute("aria-expanded", "true");
		themeSection.sync();
		settingsTitle.focus();
	};
	const closeSettings = ({restoreFocus = true} = {}) => {
		if (!isSettingsOpen()) return;
		settings.hidden = true;
		settingsBtn.setAttribute("aria-expanded", "false");
		if (restoreFocus) (settingsOpener?.isConnected ? settingsOpener : settingsBtn).focus();
		settingsOpener = null;
	};

	/* ---------- Help ---------- */
	const toggleHelp = (show = help.hidden) => {
		help.hidden = !show;
		helpBtn.setAttribute("aria-expanded", String(show));
		if (!show) {
			hint.hidden = true;
			safeSet(storage, HELP_SEEN_STORAGE_KEY, "1");
		}
	};

	/* ---------- Page keys and outside clicks ---------- */
	const onKeyDown = (evt) => {
		if (evt.defaultPrevented || evt.ctrlKey || evt.metaKey || evt.altKey || doc.querySelector(".dlg-scrim")) return;
		if (evt.key === "Escape") {
			if (isSettingsOpen()) { evt.preventDefault(); closeSettings(); return; }
			if (!help.hidden) { evt.preventDefault(); toggleHelp(false); helpBtn.focus(); }
			return;
		}
		if (isTypingTarget(evt.target)) return;
		if (evt.key === "?") { evt.preventDefault(); toggleHelp(); return; }
		const next = lensForKey(evt.key);
		if (next && !isSettingsOpen()) { evt.preventDefault(); setLens(next); }
	};
	const onPointerDown = (evt) => {
		if (!isSettingsOpen()) return;
		if (settings.contains(evt.target) || settingsBtn.contains(evt.target)) return;
		if (evt.target.closest?.(".dlg-scrim")) return;
		closeSettings({restoreFocus: false});
	};
	doc.addEventListener("keydown", onKeyDown);
	doc.addEventListener("pointerdown", onPointerDown, true);

	renderLens();
	renderSummary();

	return {
		root,
		header,
		mounts: Object.fromEntries(Object.entries(MOUNTS).map(([k, id]) => [k, doc.getElementById(id)])),
		getLens: () => lens,
		setLens,
		onLensChange: (fn) => { lensListeners.add(fn); return () => lensListeners.delete(fn); },
		setSummary: (next = {}) => { summary = {...summary, ...next}; renderSummary(); },
		setControl,
		openSettings,
		closeSettings,
		isSettingsOpen,
		isHelpOpen: () => !help.hidden,
		toggleHelp,
		destroy: () => {
			doc.removeEventListener("keydown", onKeyDown);
			doc.removeEventListener("pointerdown", onPointerDown, true);
		},
	};
};

/* ---------- Pieces ---------- */

/** Keep the grant from opening the picker, not a possibly different one when the file arrives. */
export function buildImportInput ({onImportFile, getEditToken}, attrs) {
	let token;
	return h("input", {type: "file",
		...attrs,
		accept: ".json,application/json",
		disabled: !onImportFile,
		onclick: () => { token = getEditToken?.(); },
		oncancel: () => { token = undefined; },
		onchange: (evt) => {
			const file = evt.target.files?.[0];
			evt.target.value = "";
			if (file) onImportFile?.(file, token);
			token = undefined;
		}});
}

function buildEmpty (actions) {
	const fileInput = buildImportInput(actions, {name: "pt-import-file"});
	return h("div", {class: "empty", id: MOUNTS.empty},
		h("h2", {}, "No one at the table yet"),
		h("p", {}, "Add your players by hand, or bring them in from their Character Sheet exports."),
		h("div", {class: "empty__acts"},
			h("button", {type: "button", class: "btn btn--primary", disabled: !actions.onAdd, onclick: () => actions.onAdd?.()}, icon("plus"), "Add character"),
			h("label", {class: `btn filebtn${actions.onImportFile ? "" : " is-disabled"}`}, icon("upload"), "Import from Character Sheet (JSON)", fileInput),
			h("button", {type: "button", class: "btn btn--ghost", disabled: !actions.onImportDmScreen, onclick: () => actions.onImportDmScreen?.()}, "Import from the DM Screen")));
}

function buildThemeSection ({themes, themeModel, root, storage}) {
	const buttons = themes.map(t => h("button", {
		type: "button",
		class: "thm",
		role: "radio",
		"data-theme-id": t.id,
		"aria-checked": "false",
		tabindex: "-1",
		"aria-describedby": `pt-thm-d-${t.id}`,
	},
	buildPreview(t.id),
	h("span", {class: "thm__cap"}, h("b", {}, t.name), h("span", {class: "thm__ck"}, icon("check"))),
	h("span", {class: "thm__d", id: `pt-thm-d-${t.id}`}, t.desc)));
	const list = h("div", {class: "thm-list", role: "radiogroup", "aria-labelledby": "pt-thm-h"}, buttons);

	const current = () => themeModel.getStored(storage);
	const sync = () => {
		const id = root.dataset[themeModel.datasetKey] || current();
		buttons.forEach(b => {
			const on = b.dataset.themeId === id;
			b.setAttribute("aria-checked", String(on));
			b.tabIndex = on ? 0 : -1;
		});
	};
	const choose = (id, {focus = false} = {}) => {
		themeModel.apply(root, id);
		themeModel.setStored(id, storage);
		sync();
		if (focus) buttons.find(b => b.dataset.themeId === id)?.focus();
	};
	buttons.forEach((b, i) => {
		b.addEventListener("click", () => choose(b.dataset.themeId));
		b.addEventListener("keydown", (evt) => {
			const next = nextRadioIndex(evt.key, i, buttons.length);
			if (next == null) return;
			evt.preventDefault();
			choose(buttons[next].dataset.themeId, {focus: true});
		});
	});
	sync();

	return {
		el: h("section", {class: "dr__sec"},
			h("h3", {id: "pt-thm-h"}, "Theme"),
			h("p", {class: "hint"}, "Colours and atmosphere only, saved on this device. Previews follow the current Day/Night mode."),
			list),
		sync,
	};
}

/** A mini table row painted in theme `id`'s own tokens. */
function buildPreview (id) {
	const tok = (txt) => h("span", {class: "pt-thm-pv__tok"}, txt);
	return h("span", {class: "pt-thm-pv", "data-pt-theme": id, "aria-hidden": "true"},
		h("span", {class: "pt-thm-pv__top"}, h("span", {class: "pt-thm-pv__h"}, "Party"), h("span", {class: "pt-thm-pv__btn"})),
		h("span", {class: "pt-thm-pv__card"},
			h("span", {class: "pt-thm-pv__band"}),
			h("span", {class: "pt-thm-pv__row pt-thm-pv__best"},
				tok("TI"),
				h("span", {class: "pt-thm-pv__lines"}, h("span", {class: "pt-thm-pv__ln"}), h("span", {class: "pt-thm-pv__bar"}, h("i", {}))),
				h("span", {class: "pt-thm-pv__chip"}, "Prone")),
			h("span", {class: "pt-thm-pv__row"},
				tok("K"),
				h("span", {class: "pt-thm-pv__lines"}, h("span", {class: "pt-thm-pv__ln", style: {width: "52%"}}), h("span", {class: "pt-thm-pv__bar"}, h("i", {style: {width: "38%"}}))),
				h("span", {class: "pt-thm-pv__chip"}, "Hidden"))));
}
