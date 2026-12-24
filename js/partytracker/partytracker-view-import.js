/**
 * Character Sheet import for the Party Tracker page: the file picker (header, empty state, Settings) and
 * drag-and-drop of an export anywhere on the page.
 *
 * Re-importing the same sheet updates its character in place (matched by Character Sheet id, or by name once the
 * DM confirms), so the toast says either "Added X" or "Updated X" — the update with an Undo. Anything that is not a
 * Character Sheet export gets a plain-language error instead of a stack trace.
 *
 * A file is first read by the Character Sheet itself (`pDeriveSheetValues`, loaded on demand) so AC, HP, speeds,
 * initiative, saves, skills and passives match what the sheet shows; if that fails the importer's static estimate
 * is used.
 */

import {PartyTrackerImporter} from "../dmscreen/partytracker/dmscreen-partytracker-import.js";
import {pDeriveSheetValues} from "./partytracker-cs-derive.js";

/** Friendly copy for a file that could not be imported. */
export const IMPORT_ERRORS = Object.freeze({
	notJson: name => ({msg: `Couldn't read ${name}`, sub: "It isn't a JSON file. Export the character from the Character Sheet page (Export → JSON) and drop that file here."}),
	notSheet: name => ({msg: `${name} isn't a Character Sheet export`, sub: "Export the character from the Character Sheet page (Export → JSON) and drop that file here."}),
	tooMany: () => ({msg: "Drop one file at a time", sub: "Each Character Sheet export holds one character."}),
	empty: name => ({msg: `${name} is empty`, sub: null}),
	control: () => ({msg: "Import cancelled", sub: "Editing control changed. Import the file again in the editing tab."}),
});

const MAX_BYTES = 20 * 1024 * 1024;

const readText = async file => (typeof file.text === "function" ? file.text() : new Response(file).text());

/**
 * @param {object} o
 * @param {import("./partytracker-store.js").PartyTrackerStore} o.store
 * @param {{showRow?(id: string): boolean, undo?(): unknown}} [o.table]
 * @param {{show(t: object): unknown}} [o.toasts]
 * @param {(match: {id: string, name: string}) => boolean} [o.confirmNameMatch] Asked before a name-only match replaces a character.
 * @param {(json: object) => Promise<object|null>} [o.pDerive] Reads the Character Sheet's own totals for an export.
 * @param {Function} [o.getEditToken] A different token after a wait means this import is stale.
 * @returns {{importFile(file: File|Blob & {name?: string}): Promise<{status: string, id?: string}>, importJson(json: unknown, name?: string, opts?: {derived?: object|null, token?: object}): {status: string, id?: string}}}
 */
export function createImporter ({store, table = null, toasts = null, confirmNameMatch = () => false, pDerive = pDeriveSheetValues, getEditToken = () => store.canEdit ? store : null}) {
	const fail = (kind, name) => {
		toasts?.show({kind: "error", ...IMPORT_ERRORS[kind](name)});
		return {status: "error", reason: kind};
	};

	const importJson = (json, fileName = "That file", {derived = null, token = getEditToken()} = {}) => {
		if (!token || token !== getEditToken()) return fail("control");
		let res;
		try {
			const match = store.findImportMatch(json, {derived});
			const replaceNameMatch = match?.matchedBy === "name" ? !!confirmNameMatch(match) : false;
			if (token !== getEditToken()) return fail("control");
			res = store.importCharacterSheet(json, {replaceNameMatch, derived});
		} catch {
			return fail("notSheet", fileName);
		}
		const name = store.getCharacter(res.id)?.name || "character";
		if (res.status === "updated") {
			const u = store.peekUndo();
			toasts?.show({
				kind: "ok",
				msg: `Updated ${name}`,
				sub: "From the Character Sheet. Notes, bonuses and counters are kept.",
				onUndo: () => {
					if (token !== getEditToken()) return;
					// Only undo the re-import this toast names, never something done since.
					const top = store.peekUndo();
					if (!u || !top || top.label !== u.label || top.id !== u.id) return;
					if (table?.undo) table.undo();
					else store.undo();
				},
			});
		} else {
			toasts?.show({kind: "ok", msg: `Added ${name}`});
		}
		table?.showRow?.(res.id);
		return {status: res.status, id: res.id};
	};

	const importFile = async (file) => {
		const token = getEditToken();
		if (!token) return fail("control");
		const name = file?.name || "That file";
		if (!file) return fail("notSheet", name);
		if (file.size === 0) return fail("empty", name);
		if (file.size > MAX_BYTES) return fail("notSheet", name);
		let json;
		try {
			const text = await readText(file);
			if (!text.trim()) return fail("empty", name);
			json = JSON.parse(text);
		} catch {
			return fail("notJson", name);
		}
		if (token !== getEditToken()) return fail("control");
		if (!PartyTrackerImporter.validate(json).valid) return fail("notSheet", name);
		const derived = await pDerive(json).catch(() => null);
		return importJson(json, name, {derived, token});
	};

	return {importFile, importJson};
}

const hasFiles = evt => [...(evt.dataTransfer?.types || [])].includes("Files");

/**
 * Accept a dropped file anywhere on the page, with a full-page "Drop a Character Sheet export" overlay while a
 * file is dragged over it. Ignores drags that carry no files (text, links).
 *
 * Listens in the capture phase on `document` and stops file drags there: the site's shared homebrew drop handler
 * (`BrewUtil` → `document.body`) would otherwise install a dropped Character Sheet export as homebrew.
 * @param {object} o
 * @param {HTMLElement} o.root `#pt-root`; the overlay is appended here.
 * @param {(file: File) => unknown} o.onFile
 * @param {{show(t: object): unknown}} [o.toasts]
 * @param {() => boolean} [o.isBlocked] True during a modal or when this tab cannot edit.
 * @returns {{destroy(): void, reset(): void, overlay: HTMLElement}}
 */
export function installDropZone ({root, onFile, toasts = null, isBlocked = () => false}) {
	const doc = root.ownerDocument;
	const target = doc;
	const overlay = doc.createElement("div");
	overlay.className = "pt-drop";
	overlay.hidden = true;
	overlay.setAttribute("aria-hidden", "true");
	overlay.innerHTML = `<div class="pt-drop__card"><b>Drop a Character Sheet export</b><span>New characters are added; a sheet already at the table is updated.</span></div>`;
	root.append(overlay);

	let depth = 0;
	const show = (on) => { overlay.hidden = !on; };

	const onEnter = (evt) => {
		if (!hasFiles(evt) || isBlocked()) return;
		evt.preventDefault();
		depth++;
		show(true);
	};
	const onOver = (evt) => {
		if (!hasFiles(evt)) return;
		evt.preventDefault();
		evt.stopPropagation();
		if (evt.dataTransfer) evt.dataTransfer.dropEffect = isBlocked() ? "none" : "copy";
	};
	const onLeave = (evt) => {
		if (!hasFiles(evt)) return;
		depth = Math.max(0, depth - 1);
		if (!depth) show(false);
	};
	const onDrop = (evt) => {
		if (!hasFiles(evt)) return;
		evt.preventDefault();
		evt.stopPropagation();
		depth = 0;
		show(false);
		if (isBlocked()) return;
		const files = [...(evt.dataTransfer?.files || [])];
		if (!files.length) return;
		if (files.length > 1) {
			toasts?.show({kind: "warn", ...IMPORT_ERRORS.tooMany()});
			return;
		}
		onFile(files[0]);
	};
	const onEnd = () => { depth = 0; show(false); };

	const events = [["dragenter", onEnter], ["dragover", onOver], ["dragleave", onLeave], ["drop", onDrop], ["dragend", onEnd]];
	events.forEach(([type, fn]) => target.addEventListener(type, fn, true));

	return {
		overlay,
		reset: onEnd,
		destroy: () => {
			events.forEach(([type, fn]) => target.removeEventListener(type, fn, true));
			overlay.remove();
		},
	};
}
