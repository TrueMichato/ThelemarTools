// Party Tracker page entry point (partytracker.html).
//
// The colour theme goes on #pt-root before the page is shown, so it never paints in the default first. Then:
// the store loads the party (migrating it from the DM Screen on first run, asking which party when the DM Screen
// holds several), the shell builds the header / Settings / empty state, and the views render into its mounts.
//
// Later phases plug in through `registerArea(name, mount)` — see AREAS below. Each mount function receives the
// page context `{root, store, engine, shell, table, toasts, popover, hover, tooltip, canEdit, getEditToken}` and may return
// `{handleEscape?(evt), handleKey?(evt), destroy?()}` so it joins the page's keyboard map.
import {PT_THEMES, themeModel, themeRoot} from "./partytracker/partytracker-theme-model.js";
import {createShell} from "./partytracker/partytracker-shell.js";
import {PartyTrackerStore} from "./partytracker/partytracker-store.js";
import {createPartyControl} from "./partytracker/partytracker-control.js";
import {PartyRosterStore} from "./partytracker/partytracker-roster.js";
import {PartyTrackerEngine as engine, getTotalLevel, isDowned} from "./partytracker/partytracker-engine.js";
import {chooseParty} from "./partytracker/partytracker-view-chooser.js";
import {createToasts} from "./partytracker/partytracker-view-toasts.js";
import {createTable} from "./partytracker/partytracker-view-table.js";
import {mountGlance} from "./partytracker/partytracker-view-glance.js";
import {createConditionsPopover} from "./partytracker/partytracker-view-popover.js";
import {createTooltip} from "./partytracker/partytracker-view-tooltip.js";
import {createHover} from "./partytracker/partytracker-view-hover.js";
import {triageOrder} from "./partytracker/partytracker-view-columns.js";
import {mountCheckbar} from "./partytracker/partytracker-view-checkbar.js";
import {mountDrawer} from "./partytracker/partytracker-view-drawer.js";
import {mountSettings} from "./partytracker/partytracker-view-settings.js";
import {createImporter, installDropZone} from "./partytracker/partytracker-view-import.js";
import {chooseReimport} from "./partytracker/partytracker-view-reimport.js";

/** The page areas later phases fill. Each is a shell mount id plus a slot in the keyboard map. */
export const AREAS = Object.freeze({
	checkbar: "checkbar", // Phase 5: check bar (skill / save / DC / mode) and the odds column via table.setCheckColumn
	glance: "glance", // Phase 6: glance band under the table; highlights rows via table.highlight(id)
	drawer: "drawer", // Phase 7: the chunked edit drawer; receives table row "open" requests
});

const root = themeRoot();
themeModel.apply(root, themeModel.getStored());
root.hidden = false;

const getStorage = () => {
	try {
		return globalThis.localStorage || null;
	} catch {
		return null;
	}
};
const storage = getStorage();

const isTyping = el => !!el && (el.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]), textarea, select") || el.isContentEditable);

/* ---------- Store ---------- */

export const store = new PartyTrackerStore({
	locks: null,
	getOwnerLock: () => control.getOwnerLock(),
	chooseParty: candidates => chooseParty({root, candidates, signal: control.getOwnerSignal()}),
});
const getEditToken = () => control.getEditToken();
const canEdit = () => !!getEditToken();

/* ---------- Page actions (shell header + empty state) ---------- */

let toasts = null;
let table = null;
const areas = new Map();

let importer = null;

const hasPendingInput = () => !!root.querySelector(".dlg-scrim, .chip--out")
	|| areas.get(AREAS.drawer)?.hasPendingInput?.()
	|| [...table.el.querySelectorAll(".hp-edit input, [data-act=heal] input")].some(el => el.value || el.validity.badInput);

const actions = {
	getEditToken,
	onTakeOver: () => control.takeOver(),
	onRetry: () => control.retry(),
	onExport: () => DataUtil.userDownload(store.getPersistenceStatus().dirty ? "party-draft" : "party", store.getSaveableState(), {isSkipAdditionalMetadata: true}),
	onAdd: () => {
		if (!canEdit()) return;
		const id = store.addCharacter({name: "New character"});
		const drawer = areas.get(AREAS.drawer);
		if (drawer?.open) drawer.open(id, {isNew: true});
		else table?.focusRow(id, {scroll: true});
		toasts?.show({msg: "Added New character", sub: drawer?.open ? null : "Import a Character Sheet export to fill in the details"});
	},
	onImportFile: async (file, token = getEditToken()) => {
		const res = await importer.importFile(file, {token});
		if (!token || token.aborted || token !== getEditToken() || !["added", "updated"].includes(res.status)) return;
		shell.closeSettings({restoreFocus: false});
		const drawer = areas.get(AREAS.drawer);
		if (drawer?.isOpen(res.id)) drawer.open(res.id);
		else drawer?.close({restoreFocus: false});
	},
	onImportDmScreen: async () => {
		const signal = getEditToken();
		if (!signal) return;
		try {
			const candidates = await store.pGetLegacyParties();
			if (signal !== getEditToken()) return;
			if (!candidates.length) {
				toasts.show({msg: "No Party Tracker panels found on your DM Screen"});
				return;
			}
			const pick = candidates.length > 1
				? await chooseParty({root, candidates, signal, title: "Import which party?", intro: "Your DM Screen has more than one Party Tracker panel. The party you pick replaces the one on this page; you can undo it.", declineLabel: "Cancel"})
				: candidates[0];
			if (!pick || signal !== getEditToken()) return;
			const hadParty = store.getCharacters().length > 0;
			if (!store.importLegacyParty(pick)) return;
			if (hadParty) table.offerUndo();
			else toasts.show({msg: `Imported ${pick.count} ${pick.count === 1 ? "character" : "characters"} from the DM Screen`});
		} catch (error) {
			if (!signal.aborted) toasts.show({kind: "error", msg: "Couldn't import the DM Screen party", sub: error.message});
		}
	},
	onDownPill: () => {
		const first = triageOrder(store.getPresentCharacters()).find(isDowned);
		if (first) table?.showRow(first.id);
	},
};

/* ---------- Shell and views ---------- */

export const shell = createShell({root, themeModel, themes: PT_THEMES, storage, actions});
toasts = createToasts({mount: shell.mounts.toasts});
const control = createPartyControl({
	store,
	storage,
	onChange: state => syncControl(state),
	hasPendingInput,
});

let popover = null;
let hover = null;
const openConditions = (id) => {
	if (!canEdit()) return;
	hover?.hide();
	popover?.open(id);
};

table = createTable({
	root,
	mount: shell.mounts.table,
	store,
	shell,
	toasts,
	storage,
	hooks: {
		getEditToken,
		onRetryCalculation: id => importer.retryCalculation(id),
		isRetrying: id => importer.isRetrying(id),
		onOpen: (id) => {
			const drawer = areas.get(AREAS.drawer);
			if (drawer?.open) drawer.open(id);
			else if (canEdit()) table.openHpEditor(id);
		},
		onConditions: openConditions,
		onHideHover: () => hover?.hide(),
		isOpen: id => !!areas.get(AREAS.drawer)?.isOpen?.(id),
	},
});
importer = createImporter({store, table, toasts, getEditToken, hasPendingInput, chooseReimport: (match, signal) => chooseReimport({root, match, signal})});
popover = createConditionsPopover({root, store, table});
const tooltip = createTooltip({root, store});
hover = createHover({root, store, table, onConditions: openConditions});

const updateSummary = () => {
	const chars = store.getPresentCharacters();
	const levels = chars.map(c => getTotalLevel(c)).filter(n => n > 0);
	shell.setSummary({
		count: chars.length,
		absent: store.getCharacters().length - chars.length,
		avgLevel: levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 0,
		down: chars.filter(isDowned).length,
	});
};
store.addChangeListener((evt) => {
	if (evt.type === "saveError") return;
	updateSummary();
	if (evt.type === "load" && evt.status === "migrated") {
		const n = store.getCharacters().length;
		toasts.show({msg: `Brought ${n} ${n === 1 ? "character" : "characters"} over from your DM Screen`, sub: "The DM Screen itself is unchanged."});
	}
});

/* ---------- Area hooks for later phases ---------- */

const ctx = {root, store, engine, shell, table, toasts, popover, hover, tooltip, canEdit, getEditToken};

/**
 * Plug a later-phase area into the page. `mount(ctx)` is called once, with `ctx.mount` set to the area's shell
 * mount element; it may return `{open?(id, opts), isOpen?(id), handleEscape?(evt), handleKey?(evt), destroy?()}`.
 * `handleEscape` / `handleKey` return true when they handled the key.
 */
export function registerArea (name, mount) {
	if (!Object.values(AREAS).includes(name)) throw new Error(`Unknown Party Tracker area "${name}"`);
	areas.get(name)?.destroy?.();
	const api = mount({...ctx, mount: shell.mounts[name]}) || {};
	areas.set(name, api);
	if (name === AREAS.drawer) table.render();
	return api;
}

registerArea(AREAS.checkbar, mountCheckbar);
registerArea(AREAS.glance, mountGlance);
registerArea(AREAS.drawer, mountDrawer);

/* ---------- Settings (rules) and import by drag-and-drop ---------- */

const settings = mountSettings({store, canEdit, getEditToken, mount: shell.mounts.settingsBody, onImportFile: actions.onImportFile, onImportDmScreen: actions.onImportDmScreen});
const dropZone = installDropZone({root, toasts, onFile: actions.onImportFile, isBlocked: () => !canEdit() || !!root.ownerDocument.querySelector(".dlg-scrim")});

// Morph replaces attributes on each render. Leave navigation, the read-only drawer and check controls live.
const editSelector = "[data-act^=hp], [data-act^=load], [data-act^=cond-], [data-act=exh], [data-act=ds], [data-act=stabilize], [data-act=heal], [data-act=retry-calculation], .hp-edit";
table.onRender(() => {
	if (canEdit()) return;
	table.el.querySelectorAll("button, input").forEach(el => { if (el.closest(editSelector)) el.disabled = true; });
});
const blockTableEdit = evt => {
	if (canEdit() || !evt.target.closest(editSelector)) return;
	evt.preventDefault();
	evt.stopPropagation();
};
table.el.addEventListener("click", blockTableEdit, true);
table.el.addEventListener("submit", blockTableEdit, true);

let wasEditable = false;
function syncControl (state) {
	shell.setControl({...state, roster: !state.hasRead && state.status.error ? PartyRosterStore.get() : null});
	if (state.editable === wasEditable) return;
	wasEditable = state.editable;
	if (!state.editable) {
		importer.clear();
		dropZone.reset();
		popover.close(false);
		table.closeEditors();
		toasts.clear();
	}
	settings.sync();
	areas.get(AREAS.drawer)?.render?.();
	table.render();
}

/* ---------- Keyboard map ---------- */

// Capture phase, so the popups win over the shell's own Escape (which only closes Settings / Tips).
const onKeyDownCapture = (evt) => {
	if (evt.defaultPrevented) return;
	if (root.ownerDocument.querySelector(".dlg-scrim")) return; // a modal (the party chooser) owns the keyboard
	const ae = root.ownerDocument.activeElement;
	if (evt.key === "Escape") {
		const done = () => { evt.preventDefault(); evt.stopPropagation(); };
		if (hover.handleEscape()) return done();
		if (tooltip.handleEscape()) return done();
		if (hover.closePinned()) return done();
		if (popover.isOpen()) { popover.close(true); return done(); }
		if (table.handleEscape()) return done();
		for (const a of areas.values()) if (a.handleEscape?.(evt)) return done();
		if (shell.isSettingsOpen() || shell.isHelpOpen()) return; // the shell closes them
		if (table.getCheck()) { table.setCheck(null); return done(); }
		return;
	}
	if ((evt.ctrlKey || evt.metaKey) && !evt.shiftKey && !evt.altKey && evt.key.toLowerCase() === "z") {
		if (isTyping(ae)) return;
		evt.preventDefault();
		if (canEdit()) table.undo();
		return;
	}
	if (isTyping(ae) || evt.ctrlKey || evt.metaKey || evt.altKey) return;
	if (!canEdit() && table.el.contains(ae) && ["h", "c"].includes(evt.key.toLowerCase())) {
		evt.preventDefault();
		evt.stopPropagation();
		return;
	}
	for (const a of areas.values()) if (a.handleKey?.(evt)) { evt.preventDefault(); return; }
};
root.ownerDocument.addEventListener("keydown", onKeyDownCapture, true);

/* ---------- Fit to the viewport ---------- */

// With a party loaded, #pt-app fills the window below the site navbar and the table body scrolls, so the
// Skills coverage band and the glance band stay on screen. The navbar's height varies, so measure it.
const app = root.ownerDocument.getElementById("pt-app");
const fitTop = () => {
	if (!app) return;
	const top = app.getBoundingClientRect().top + (globalThis.scrollY || 0);
	root.style.setProperty("--pt-fit-top", `${Math.max(0, Math.round(top))}px`);
};
fitTop();
globalThis.addEventListener?.("resize", fitTop);
globalThis.addEventListener?.("load", fitTop, {once: true});

/* ---------- Load ---------- */

updateSummary();
export const ready = control.start();

export {table, toasts, popover, hover, tooltip};
