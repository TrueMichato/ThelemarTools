import {CharacterSheetModal} from "./charactersheet-modal.js";

function getClassLabel (classes) {
	if (!classes.length) return "Level 0 · No class";
	const total = classes.reduce((sum, cls) => sum + (Number(cls?.level) || 0), 0);
	const names = classes.map(cls => `${cls?.name || "Unknown class"}${classes.length > 1 ? ` ${Number(cls?.level) || 0}` : ""}`);
	return `Level ${total} · ${names.join(" / ")}`;
}

function getSaveLabel (record, isRecovery) {
	const date = new Date(Number(record._savedAt));
	const time = date.getTime() > 0 ? date.toLocaleString() : "time unknown";
	return `${isRecovery ? "Recovery copy" : "Saved"} · ${time}`;
}

// Recovery records are winners already identified by the Page, not a second roster.
// Keep the displayed record by reference for comparison, never as authority for a write.
function getRows ({active, savedCharacters, recoveryCharacters = [], saveStatus}) {
	if (!Array.isArray(savedCharacters) || !Array.isArray(recoveryCharacters)) return null;
	const records = new Map();
	for (const record of savedCharacters) {
		if (!record?.id || records.has(record.id)) return null;
		records.set(record.id, {expected: record, isRecovery: false});
	}
	for (const record of recoveryCharacters) {
		if (!record?.id || records.get(record.id)?.isRecovery) return null;
		records.set(record.id, {expected: record, isRecovery: true});
	}
	const rows = [];
	const labels = new Set();
	const repeated = new Set();
	const addRow = (character, isActive) => {
		const {id} = character;
		const classes = Array.isArray(character.classes) ? character.classes : [];
		const {expected = null, isRecovery = false} = records.get(id) || {};
		const name = (typeof character.name === "string" && character.name.trim()) || "Unnamed Character";
		const classLabel = getClassLabel(classes);
		const saveLabel = expected ? getSaveLabel(expected, isRecovery) : "Not saved yet";
		const source = isActive ? "current" : isRecovery ? "recovery" : "saved";
		const detail = isActive && saveStatus === "draft" ? "Unsaved draft" : saveLabel;
		const search = [name, ...classes.map(cls => cls?.name)].join(" ").toLowerCase();
		const label = `${name} · ${classLabel} · ${detail}`;
		if (labels.has(label)) repeated.add(label);
		labels.add(label);
		rows.push({id, name, classLabel, detail, label, search, source, expected});
	};
	if (active?.id) addRow(active, true);
	for (const {expected} of records.values()) {
		if (expected.id !== active?.id) addRow(expected, false);
	}

	// Imported and legacy saves can share even the same class, level and displayed time.
	for (const row of rows) {
		if (repeated.has(row.label)) row.detail += ` · ID ${row.id}`;
	}
	return rows;
}

function makeRow (row, {blocked, saving, readUnavailable, run, isViewer}) {
	const {id, name, classLabel, detail, source, expected} = row;
	const current = source === "current";
	const item = document.createElement("li");
	item.dataset.search = row.search;
	item.dataset.characterId = id;
	if (current) item.setAttribute("aria-current", "true");
	const escape = CharacterSheetModal._escapeHtml;
	const save = readUnavailable ? "Save details unavailable" : detail;
	item.innerHTML = `<div class="charsheet__library-row">
		<div class="charsheet__library-identity">
			<strong>${escape(name)}</strong>${current ? " · Current sheet" : ""}
			<div>${escape(classLabel)}</div>
			<div class="ve-muted">${escape(save)}</div>
		</div>
		<div class="charsheet__library-controls" data-role="controls"></div>
	</div>`;
	const controls = item.querySelector("[data-role=controls]");
	const add = (action, label, disabled) => {
		const button = makeButton(action, label, disabled);
		button.setAttribute("aria-label", `${label} ${name}, ${classLabel}, ${current ? "current sheet" : save}`);
		button.value = id;
		button.addEventListener("click", () => run(button, {id, source, expected}));
		controls.append(button);
	};
	if (!current) add("open", "Open", blocked);
	add("duplicate", "Duplicate", blocked || isViewer);
	add("export", "Export", saving);
	if (expected) add("delete", "Delete", blocked || isViewer);
	return item;
}

function makeButton (action, label, disabled) {
	const button = document.createElement("button");
	button.type = "button";
	button.className = `ve-btn ${action === "open" ? "ve-btn-primary" : "ve-btn-default"}`;
	button.dataset.action = action;
	button.textContent = label;
	button.disabled = disabled;
	return button;
}

export class CharacterSheetLibrary {
	/**
	 * getView reads Page metadata only: active {id, name, classes}, savedCharacters,
	 * optional winning recoveryCharacters, rosterStatus (loading/ready/error),
	 * saveStatus (draft/saving/saved/error) and reopen (boolean, null if unavailable).
	 * pRun owns confirmation, fresh locked target checks and all side effects. Row
	 * commands include {id, source: "current"|"saved"|"recovery", expected}; reopen
	 * sends {enabled}. Return {isClose, message, error} or nothing on cancel.
	 * Call render when an external save or roster read settles.
	 */
	static async pShow ({getView, pRun, focusRestoreTarget = null}) {
		let pending = false;
		let closed = false;
		const {eleModalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: "Characters",
			isWidth100: true,
			isMinWidth0: true,
			isMinHeight0: true,
			focusRestoreTarget,
			fnCanClose: () => !pending,
			cbClose: () => { closed = true; },
		});

		eleModalInner.innerHTML = `<div class="charsheet__library" tabindex="-1">
			<div class="charsheet__library-controls">
				<button type="button" class="ve-btn ve-btn-default" data-action="new">New</button>
				<button type="button" class="ve-btn ve-btn-default" data-action="import">Import</button>
				<label class="charsheet__reopen-last">
					<input type="checkbox" data-action="reopen"> Reopen my last character
				</label>
			</div>
			<div data-role="preference"></div>
			<div class="charsheet__library-controls ve-my-2">
				<label class="charsheet__library-identity ve-mb-0">Search by name or class
					<input type="search" class="ve-form-control">
				</label>
				<button type="button" class="ve-btn ve-btn-default" data-role="clear" aria-label="Clear search">Clear</button>
			</div>
			<div role="status" aria-atomic="true">
				<div data-role="progress"></div>
				<div data-role="count" class="ve-muted"></div>
			</div>
			<div role="alert"></div>
			<div data-role="retry" class="charsheet__library-controls"></div>
			<ul role="list" aria-label="Local characters" class="ve-m-0 ve-p-0"></ul>
			<div class="charsheet__library-bulk" hidden>
				<button type="button" class="ve-btn ve-btn-default" data-action="bulkDelete">Bulk delete…</button>
			</div>
		</div>`;
		const root = eleModalInner.querySelector(".charsheet__library");
		const search = root.querySelector("input[type=search]");
		const clear = root.querySelector("[data-role=clear]");
		const reopen = root.querySelector("[data-action=reopen]");
		const list = root.querySelector("ul");
		const progress = root.querySelector("[data-role=progress]");
		const count = root.querySelector("[data-role=count]");
		const alert = root.querySelector("[role=alert]");
		const retry = root.querySelector("[data-role=retry]");
		const bulk = root.querySelector("[data-action=bulkDelete]");
		const create = root.querySelector("[data-action=new]");
		const importButton = root.querySelector("[data-action=import]");
		let summary = "";

		const filter = () => {
			const terms = search.readOnly ? [] : search.value.toLowerCase().split(/\s+/).filter(Boolean);
			let visible = 0;
			for (const item of list.children) {
				item.hidden = !terms.every(term => item.dataset.search.includes(term));
				if (!item.hidden) ++visible;
			}
			clear.disabled = !search.value;
			bulk.parentElement.hidden = bulk.disabled || !!terms.length;
			if (!terms.length) count.textContent = summary;
			else count.textContent = visible ? `${visible} of ${list.children.length} shown` : "No matches. Try another name or class.";
		};
		search.addEventListener("input", filter);
		clear.addEventListener("click", () => {
			search.value = "";
			filter();
			search.focus();
		});

		const render = ({trigger = document.activeElement, message = "", error = ""} = {}) => {
			if (closed || pending) return;
			const view = getView();
			const {rosterStatus, saveStatus, active} = view;
			const rows = rosterStatus === "ready" ? getRows(view) : null;
			const loading = rosterStatus === "loading";
			const saving = saveStatus === "saving";
			const saveFailed = saveStatus === "error";
			const blocked = !rows || saving || saveFailed;
			const readError = !rows && !loading;

			search.readOnly = !rows;
			reopen.checked = view.reopen === true;
			reopen.disabled = view.reopen == null;
			root.querySelector("[data-role=preference]").textContent = reopen.disabled ? "Reopen preference unavailable in this browser." : "";
			create.disabled = blocked || view.isUnavailable;
			importButton.disabled = blocked || view.isUnavailable;
			bulk.disabled = blocked || view.isViewer || view.savedCharacters.length < 2;
			progress.textContent = [loading && "Loading saved characters…", saving && "Saving current sheet…", message].filter(Boolean).join(" ");
			alert.textContent = [
				view.isTemporary && "Storage is limited in this browser. Export your edits before leaving.",
				readError && "Could not read the saved characters. Retry to refresh the list.",
				saveFailed && "Save failed. Retry or export your current sheet before leaving.",
				error,
			].filter(Boolean).join(" ");
			list.setAttribute("aria-busy", String(loading || saving));
			retry.replaceChildren();
			if (readError) retry.append(makeButton("retry", "Retry", saving));
			if (saveFailed && rows && active?.id) {
				const button = makeButton("retrySave", "Retry save", false);
				button.value = active.id;
				retry.append(button);
			}

			const shown = rows || getRows({active, savedCharacters: [], saveStatus});
			list.replaceChildren(...shown.map(row => makeRow(row, {blocked, saving, readUnavailable: !rows, run, isViewer: view.isViewer})));
			if (!rows) summary = "";
			else if (!rows.some(row => row.expected)) summary = `No saved characters in this browser.${blocked ? "" : " Choose New or Import."}`;
			else summary = `${rows.length} local character${rows.length === 1 ? "" : "s"}`;
			filter();

			if (trigger instanceof HTMLButtonElement && trigger.dataset.action && (!trigger.isConnected || trigger.disabled)) {
				const replacement = [...list.querySelectorAll("li:not([hidden]) button:enabled")]
					.find(button => button.value === trigger.value && button.dataset.action === trigger.dataset.action);
				(replacement || search).focus();
			}
		};

		const run = async (button, target = {}) => {
			if (closed || pending || button.disabled || !root.contains(button) || button.closest("[hidden]")) return;
			const {action} = button.dataset;
			pending = true;
			for (const control of root.querySelectorAll("[data-action]")) control.disabled = true;
			list.setAttribute("aria-busy", "true");
			progress.textContent = action === "reopen" ? "Saving preference…" : `${button.textContent}…`;
			alert.textContent = "";
			let result;
			try {
				result = await pRun({action, ...target});
			} catch (err) {
				// eslint-disable-next-line no-console
				console.error("[CharSheet] Character library action failed:", err);
				result = {error: "Could not complete this action. Check the character list before retrying."};
			} finally {
				pending = false;
			}
			if (result?.isClose && !result.error) return doClose(true, action);
			const trigger = document.activeElement === document.body ? button : document.activeElement;
			render({trigger, message: result?.message, error: result?.error});
			if (trigger === button && button.isConnected && !button.disabled) button.focus();
		};

		reopen.addEventListener("change", () => run(reopen, {enabled: reopen.checked}));
		retry.addEventListener("click", event => {
			if (event.target instanceof HTMLButtonElement) run(event.target, event.target.value ? {id: event.target.value} : {});
		});
		create.addEventListener("click", () => run(create));
		// WebKit taps can leave focus on the previous control when the nested dialog opens.
		importButton.addEventListener("click", () => run(importButton, {focusRestoreTarget: importButton}));
		bulk.addEventListener("click", () => run(bulk));
		render();
		CharacterSheetModal.focusFirst(eleModalInner, {preferSelector: window.matchMedia?.("(pointer: coarse)").matches ? ".charsheet__library" : "input[type=search]"});
		return {render, doClose, pGetResolved};
	}
}
