import {createRecordControl, pWithRecordLocks} from "../shared/record-control.js";
import {CharacterSheetModal} from "./charactersheet-modal.js";

// Navigation and inspection stay available even when the rest of the sheet is
// read-only. Dynamic controls use the same boundary as the static header.
const INSPECT = [
	"#charsheet-sel-character", "#charsheet-btn-characters", "#charsheet-btn-more",
	"#charsheet-btn-export", "#charsheet-control", "#charsheet-tabs",
	"#charsheet-box-ac", "#charsheet-box-speed", "a[data-vet-page]",
].join(", ");

export class CharacterSheetControl {
	constructor (page, {create = createRecordControl, withLocks = pWithRecordLocks, canPersist = async () => !!navigator.locks?.request && !StorageUtil.isSyncFake() && !await StorageUtil.pIsAsyncFake()} = {}) {
		this.page = page;
		this.create = create;
		this.withLocks = withLocks;
		this.canPersist = canPersist;
		this.pending = new Set();
	}

	init () {
		this.root = document.querySelector(".charsheet-page");
		this.status = document.getElementById("charsheet-control-status");
		this.action = document.getElementById("charsheet-control-action");
		this.download = document.getElementById("charsheet-control-export");
		this.download.addEventListener("click", () => this.page._onExportCharacter());
		this.action.addEventListener("click", async () => {
			const control = this.active;
			if (this.page._characterSaveStatus === "error") {
				await this.page._saveCurrentCharacter({ownerSignal: control?.getEditToken()});
			} else if (this.unavailable && control?.getEditToken()) {
				try {
					await this.requireStorage();
					this.render();
				} catch (error) {
					this.page._reportCharacterStorageError("Storage is still unavailable. Export your edits before leaving.", error);
				}
			} else if (this.page._recoveryConflict && control?.getEditToken()) await this._pResolveRecovery();
			else if (control?.phase === "requesting") control.cancel();
			else if (control?.phase === "viewer") await control.takeOver();
			else if (control && !this.page._isPristineCharacterDraft()) await control.start();
			else location.reload();
		});
		const guard = event => {
			const target = event.target;
			if (target.closest(INSPECT)) return;
			if (!target.closest("input, button, select, textarea, a") && target.closest(".charsheet__section--hp, summary")) return;
			if (this.token()) {
				if (event.type === "input") this.unfinished = target;
				if (event.type === "change" && target === this.unfinished) this.unfinished = null;
				return;
			}
			if (event.type === "keydown" && ![" ", "Enter", "Delete", "Backspace"].includes(event.key)) return;
			if (event.type !== "mousedown") event.preventDefault();
			event.stopImmediatePropagation();
		};
		for (const type of ["click", "dblclick", "contextmenu", "beforeinput", "input", "change", "keydown", "mousedown", "dragstart", "drop", "submit"]) {
			this.root.addEventListener(type, guard, true);
		}
		this.observer = new MutationObserver(() => this._disableEdits());
		this.render();
	}

	token () {
		return this.id === this.page._currentCharacterId && !this.switching && !this.unavailable && !this.page._characterCommitConflict && !this.page._recoveryConflict
			? this.active?.getEditToken() : null;
	}

	owns (signal, id) {
		return !!signal && !signal.aborted && this.id === id && this.active?.getOwnerSignal() === signal;
	}

	async requireStorage () {
		try {
			if (!await this.canPersist()) throw new Error("Editing needs Web Locks and durable browser storage. Restore access, then retry.");
			this.unavailable = false;
		} catch (error) {
			this.unavailable = true;
			this.render();
			throw error;
		}
	}

	track (promise) {
		this.pending.add(promise);
		const remove = () => this.pending.delete(promise);
		promise.then(remove, remove);
		return promise;
	}

	async drain () {
		while (this.pending.size) await Promise.allSettled([...this.pending]);
		return !this.page._characterCommitConflict && this.page._characterSaveStatus !== "error";
	}

	_hasPendingInput () {
		const page = this.page;
		return !!(this.switching || page._characterSaveStatus === "error" || page._isCharacterCommitProtected() || page._recoveryConflict
			|| (this.unfinished?.isConnected && this.unfinished === document.activeElement)
			|| page._damageIntakeAmount || page._state._data._pendingZeroHpIntervention
			|| page._respec?._engine?.isDirty || page._respec?._engine?.isMutationPending
			|| page._quickBuild?.isActive || page._playMode?._openDrawer || page._rest?._isRestPending
			|| document.querySelector(".ve-ui-modal__scroller, .pm-modal-overlay, .pm-context-menu, .cs-post-roll-offer, .charsheet-mobile__context-menu.charsheet-mobile--visible"));
	}

	async _pResolveRecovery () {
		const page = this.page;
		const token = this.active.getEditToken();
		const mirror = page._recoveryConflict;
		const id = this.id;
		DataUtil.userDownload("character-recovery", page._getRecoveryData(mirror), {isSkipAdditionalMetadata: true});
		const confirmed = await CharacterSheetModal.pGetUserBoolean({
			title: "Keep the saved character?",
			htmlDescription: "Check that your recovery download is safe. Keeping the saved character removes this recovery copy from the browser. You can import the download as a separate character.",
			textYes: "Keep saved character",
			textNo: "Cancel",
		});
		if (!confirmed || !this.owns(token, id)) return;
		try {
			await this.track(page._pWithCharacterStorageLock(async () => {
				await this.requireStorage();
				const rows = await page._pReadCharacterRoster();
				if (token !== this.active.getEditToken() || !this.owns(token, id) || JSON.stringify(rows.find(row => row.id === id)) !== JSON.stringify(page._activeCharacterRecord)) {
					throw new Error("The saved character changed.");
				}
				page._clearActiveCharacterMirror(id, {expectedSnapshot: mirror});
				if (page._readActiveCharacterMirror(id, {isStrict: true})) throw new Error("The recovery copy changed.");
			}));
			if (this.owns(token, id)) await page._pLoadCharacter(id);
		} catch (error) {
			page._reportCharacterStorageError("Could not verify both copies. Reload before choosing again.", error);
		}
	}

	async _pConfirm ({signal}) {
		if (signal.aborted || this._hasPendingInput()) return false;
		const {eleModalInner, doClose, pGetResolved} = await CharacterSheetModal.pGetShow({
			title: "Editing request",
			isMinHeight0: true,
			isMinWidth0: true,
			focusRestoreTarget: document.getElementById("charsheet-btn-characters"),
		});
		const close = () => doClose(false);
		if (signal.aborted) { close(); return false; }
		signal.addEventListener("abort", close, {once: true});
		const text = document.createElement("p");
		text.className = "charsheet__control-request";
		text.textContent = `Another tab wants to edit ${this.page._state.getName() || "Unnamed Character"} (ID ${this.id}). If you allow it, this tab will switch to view only.`;
		const actions = document.createElement("div");
		actions.className = "charsheet__control-actions";
		for (const [label, allow] of [["Keep editing", false], ["Allow takeover", true]]) {
			const button = document.createElement("button");
			button.type = "button";
			button.className = `ve-btn ${allow ? "ve-btn-default" : "ve-btn-primary"}`;
			button.textContent = label;
			button.addEventListener("click", () => doClose(allow));
			actions.append(button);
		}
		eleModalInner.append(text, actions);
		CharacterSheetModal.focusFirst(eleModalInner);
		try {
			const [allowed] = await pGetResolved();
			return allowed === true && !signal.aborted;
		} finally {
			signal.removeEventListener("abort", close);
		}
	}

	// Stage a new selection under its own grant. Do not release the previous
	// character until the new one has passed its final read and rules checks.
	async open (id, {isCurrent, pLoad}) {
		const page = this.page;
		const previous = this.active;
		if (this.id === id && previous?.getEditToken()) {
			const signal = previous.getEditToken();
			return pLoad({signal, isEditor: true, activate: () => {}, isCurrent: () => isCurrent() && this.owns(signal, id)});
		}
		const selection = this.switching = {};
		this.render();
		let activated = false;
		const current = () => this.switching === selection && isCurrent();
		const control = this.create({
			kind: "sheet",
			id,
			onChange: ({phase, message}) => {
				if (this.active !== control) {
					if (phase === "error" && current()) {
						this.message = message;
						this.render();
					}
					return;
				}
				this.message = message;
				this.render();
			},
			hasPendingInput: () => this.active !== control || this._hasPendingInput(),
			pConfirm: opts => this._pConfirm(opts),
			pFlush: async () => {
				if (this.active !== control) return true;
				if (!await this.drain()) return false;
				if (page._hasUnsavedCharacterChanges()) {
					return page._saveCurrentCharacter({isReturnStatus: true, ownerSignal: control.getOwnerSignal()});
				}
				return true;
			},
			pLoad: async ({isEditor, signal}) => {
				if (activated) {
					if (this.active !== control || page._characterSaveStatus === "error") return false;
					if (this.switching && this.switching !== selection) return !isEditor;
					if (page._isPristineCharacterDraft()) return true;
					const loadGeneration = page._beginCharacterNavigation();
					return page._pLoadCharacter_({
						charId: id,
						loadGeneration,
						isEditor,
						signal,
						isRefresh: true,
						isCurrentLoad: () => !signal.aborted && this.active === control && (!this.switching || this.switching === selection) && page._characterLoadGeneration === loadGeneration,
					});
				}
				if (!current() || signal.aborted) return false;
				return pLoad({
					isEditor,
					signal,
					isCurrent: () => current() && !signal.aborted,
					activate: () => {
						activated = true;
						this.id = id;
						this.active = control;
						this.displaced = null;
						this.unavailable = false;
						this.unfinished = null;
						this.message = "";
					},
				});
			},
		});
		try {
			const loaded = await control.start();
			return loaded && activated;
		} finally {
			if (activated) await previous?.stop();
			else await control.stop();
			if (this.switching === selection) this.switching = null;
			this.render();
		}
	}

	async withTargets (ids, fn, afterWrite) {
		const token = this.token();
		const generation = this.page._characterLoadGeneration;
		const inactive = [...ids].filter(id => id !== this.id);
		const check = () => {
			if (!token || token !== this.token() || this.page._characterLoadGeneration !== generation) {
				throw new Error("Editing control changed. Review the current sheet before trying again.");
			}
		};
		check();
		const run = async () => {
			const result = await this.page._pWithCharacterStorageLock(async () => {
				await this.requireStorage();
				check();
				return fn(check);
			});
			await afterWrite?.();
			return result;
		};
		return this.track(inactive.length ? this.withLocks({kind: "sheet", ids: inactive}, run) : run());
	}

	_disableEdits () {
		for (const el of this.root.querySelectorAll("input:enabled, textarea:enabled, select:enabled, button:enabled")) {
			if (el.closest(INSPECT)) continue;
			el.dataset.csLocked = "";
			el.disabled = true;
		}
	}

	_enableEdits () {
		for (const el of this.root.querySelectorAll("[data-cs-locked]")) {
			delete el.dataset.csLocked;
			el.disabled = false;
		}
	}

	// Restore only our own overrides before the new actor's synchronous render,
	// so that render can decide which controls are intrinsically disabled.
	prepareRender () {
		if (!this.root) return;
		this.observer.disconnect();
		this._enableEdits();
	}

	render () {
		if (!this.root) return;
		const page = this.page;
		const phase = this.switching ? "loading" : this.active?.phase || "error";
		const editable = !!this.token();
		const failed = page._characterSaveStatus === "error";
		const conflict = !!page._characterCommitConflict;
		const recovery = !!page._recoveryConflict && phase === "editor";
		const labels = {editor: "Editing", viewer: "View only", requesting: "View only", loading: "Opening character…", releasing: "Finishing saves…", error: "View only", unavailable: "View only", stopped: "View only"};
		const actions = {viewer: "Take over editing", requesting: "Cancel request", error: "Retry", unavailable: "Retry"};
		const message = page._characterRosterStatus === "error" ? "Could not read saved characters. Retry before editing."
			: this.unavailable ? "Browser storage or locking is unavailable. Export your edits or restore access and retry."
				: recovery ? "A recovery copy could not be matched. Download it before choosing which copy to keep."
					: conflict ? "The saved copy changed or could not be verified. Export your edits before reloading."
						: failed ? "Save failed. Retry or export your edits before leaving." : this.message;
		this.status.textContent = [conflict || recovery || this.unavailable ? "Saving paused" : labels[phase], message].filter(Boolean).join(". ");
		this.action.textContent = recovery ? "Download recovery…" : conflict ? "" : failed && phase === "editor" ? "Retry save" : this.unavailable ? "Retry" : actions[phase] || "";
		this.action.hidden = !this.action.textContent;
		this.download.hidden = !page._currentCharacterId || (editable && !failed) || (!failed && !page._readableRecord);
		this.root.dataset.csRole = editable ? "editor" : phase === "editor" ? "viewer" : phase;
		this.observer.disconnect();
		if (editable) this._enableEdits();
		else {
			this._disableEdits();
			this.observer.observe(this.root, {childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"]});
		}
		if (((!editable && phase !== "loading") || failed) && this.root.classList.contains("charsheet--play-mode")) page._playMode?.deactivate();
		page._characterLibrary?.render();
	}
}
