/**
 * Character Sheet import for the Party Tracker page: the file picker (header, empty state, Settings) and
 * drag-and-drop of an export anywhere on the page.
 *
 * Re-importing the same sheet updates its character in place (matched by Character Sheet id, or by name once the
 * DM confirms), so the toast says either "Added X" or "Updated X" — the update with an Undo. Anything that is not a
 * Character Sheet export gets a plain-language error instead of a stack trace.
 *
 * A file is first read by the Character Sheet itself (`pDeriveSheetValues`, loaded on demand) so AC, HP, speeds,
 * initiative, saves, skills and passives match what the sheet shows. A static estimate is labelled and can
 * be recalculated without re-importing the character's combat state.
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
	pending: () => ({msg: "Import cancelled", sub: "Finish or cancel the open edit, then import the file again."}),
	stale: () => ({msg: "Import cancelled", sub: "The character changed during review. Import the file again to compare the latest values."}),
	needsHpChoice: () => ({msg: "Current HP exceeds the new maximum", sub: "Import again and confirm how to handle the extra HP."}),
	mismatch: name => ({msg: `Couldn't retry for ${name}`, sub: "Choose the original export for this estimate. To use a newer file, import it separately."}),
});

const MAX_BYTES = 20 * 1024 * 1024;

const readText = async file => (typeof file.text === "function" ? file.text() : new Response(file).text());

const pickExport = () => new Promise(resolve => {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = ".json,application/json";
	input.onchange = () => resolve(input.files[0]);
	input.oncancel = () => resolve(null);
	input.click();
});

/**
 * @param {object} o
 * @param {import("./partytracker-store.js").PartyTrackerStore} o.store
 * @param {{showRow?(id: string): boolean, undo?(): unknown, render?(): void}} [o.table]
 * @param {{show(t: object): unknown, dismiss(t: object): void}} [o.toasts]
 * @param {Function} o.chooseReimport Resolves a name match and combat conflicts together, or null to cancel.
 * @param {Function} [o.hasPendingInput] Do not displace an uncommitted edit with a dialog or row focus.
 * @param {(json: object) => Promise<object|null>} [o.pDerive] Reads the Character Sheet's own totals for an export.
 * @param {Function} [o.getEditToken] A different token after a wait means this import is stale.
 */
export function createImporter ({store, table = null, toasts = null, chooseReimport, hasPendingInput = () => false, pDerive = pDeriveSheetValues, getEditToken = () => store.canEdit ? store : null}) {
	const inputs = new Map();
	const pending = new Map();
	let undoToast = null;
	const isCurrent = token => token && !token.aborted && token === getEditToken();
	const clear = () => {
		inputs.clear();
		pending.clear();
	};
	store.addChangeListener(({type, id}) => {
		if (type === "load" || (!id && (type === "import" || type === "undo"))) return clear();
		if (!inputs.has(id)) return;
		if (type === "remove" || type === "import") inputs.delete(id);
		if (type === "undo" && inputs.get(id)?.hash !== store.getCharacter(id)?.estimateHash) inputs.delete(id);
	});

	const fail = (kind, name) => {
		toasts?.show({kind: "error", ...IMPORT_ERRORS[kind](name)});
		return {status: "error", reason: kind};
	};

	const importJson = async (json, fileName = "That file", {derived = null, token = getEditToken(), retryId = null} = {}) => {
		if (!isCurrent(token)) return fail("control");
		let res;
		let match;
		if (retryId) res = store.retryCalculation(retryId, json, {derived});
		else {
			if (hasPendingInput()) return fail("pending");
			try {
				match = store.findImportMatch(json, {derived});
			} catch {
				return fail("notSheet", fileName);
			}
			let decision;
			if (match?.matchedBy === "name" || (match?.canUpdate && match.hasConflict)) {
				decision = await chooseReimport(match, token);
				if (!isCurrent(token)) return fail("control");
				if (!decision) return {status: "cancelled"};
				if (hasPendingInput()) return fail("pending");
			}
			res = store.importCharacterSheet(json, {
				derived,
				expectedMatch: match,
				replaceNameMatch: decision?.choice === "keep" || decision?.choice === "replace",
				replaceCombat: decision?.choice === "replace",
				reduceHp: decision?.reduceHp,
			});
			if (res.status === "stale" || res.status === "needsHpChoice") return fail(res.status);
		}
		const member = store.getCharacter(res.id);
		const name = member?.name || "character";
		if (res.status === "mismatch") return fail("mismatch", name);
		if (res.status === "kept") {
			toasts?.show({kind: "warn", msg: `Kept ${name} unchanged`, sub: "The sheet could only be estimated. Reload and import the file again to calculate its totals."});
			return res;
		}
		const estimated = member.importStatus === "estimated";
		if (estimated) inputs.set(res.id, {json, hash: member.estimateHash});
		if (res.status === "estimated") {
			toasts?.show({kind: "warn", msg: `Still estimated: ${name}`, sub: "The Character Sheet couldn't calculate these totals. Check your connection or reload and choose the original export."});
			return res;
		}
		const u = res.status === "added" && !match ? null : store.peekUndo();
		const verb = retryId ? "Recalculated" : res.status === "added" ? "Added" : "Updated";
		if (u && undoToast) toasts.dismiss(undoToast);
		const toast = toasts?.show({
			kind: estimated ? "warn" : "ok",
			msg: `${verb} ${name}${estimated ? " · Estimated" : ""}`,
			sub: estimated
				? "Speeds and bonuses may be missing. Retry calculation on the character's row."
				: retryId ? "Current HP, conditions and DM edits are kept." : res.status === "updated" ? "From the Character Sheet. Notes, bonuses and counters are kept." : null,
			onUndo: u && (() => {
				if (!isCurrent(token)) return;
				const top = store.peekUndo();
				if (!top || top.label !== u.label || top.id !== u.id) return;
				if (table?.undo) table.undo();
				else store.undo();
			}),
		});
		if (u) undoToast = toast;
		if (!retryId) table?.showRow?.(res.id);
		return {status: res.status, id: res.id};
	};

	const deriveAndImport = async (json, name, token, retryId) => {
		if (!isCurrent(token)) return fail("control");
		if (!PartyTrackerImporter.validate(json).valid) return fail("notSheet", name);
		const derived = await pDerive(json);
		return importJson(json, name, {derived, token, retryId});
	};

	const importFile = async (file, {token = getEditToken(), retryId = null} = {}) => {
		if (!isCurrent(token)) return fail("control");
		const name = file?.name || "That file";
		if (!file) return fail("notSheet", name);
		if (file.size === 0) return fail("empty", name);
		if (file.size > MAX_BYTES) return fail("notSheet", name);
		let json;
		try {
			const text = await readText(file);
			if (!isCurrent(token)) return fail("control");
			if (!text.trim()) return fail("empty", name);
			json = JSON.parse(text);
		} catch {
			return fail("notJson", name);
		}
		return deriveAndImport(json, name, token, retryId);
	};

	const retryCalculation = async id => {
		const token = getEditToken();
		if (!isCurrent(token)) return fail("control");
		if (pending.has(id)) return {status: "pending"};
		pending.set(id, token);
		table?.render?.();
		try {
			const input = inputs.get(id);
			if (input) return await deriveAndImport(input.json, "That file", token, id);
			const file = await pickExport();
			if (!isCurrent(token)) return fail("control");
			if (!file) return {status: "cancelled"};
			return await importFile(file, {token, retryId: id});
		} finally {
			if (pending.get(id) === token) {
				pending.delete(id);
				table?.render?.();
			}
		}
	};

	return {importFile, importJson, retryCalculation, isRetrying: id => pending.has(id), clear};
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
	overlay.innerHTML = `<div class="pt-drop__card"><b>Drop a Character Sheet export</b><span>Review combat changes before updating a character.</span></div>`;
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
