import {DmScreenPanelAppBase} from "../panels/dmscreen-panelapp-base.js";
import {PartyTrackerCharacterSerializer} from "./dmscreen-partytracker-serial.js";
import {PartyRosterStore} from "../../partytracker/partytracker-roster.js";
import {getRosterPanelHtml, getRosterPanelModel} from "./dmscreen-partytracker-view.js";

/** board → signature of the last roster announced with `partyTrackerUpdate`, so several panels (or the
 * BroadcastChannel and the `storage` event reporting the same write) announce one change once. */
const _lastAnnounced = new WeakMap();
const getRosterSignature = envelope => (envelope ? `${envelope.updatedAt ?? ""}` : "none");

/**
 * The DM Screen "Party Tracker" panel: a read-only view of the shared `partyRoster.v1` roster, which the
 * standalone Party Tracker page (`partytracker.html`) owns and writes.
 *
 * The state saved by the old, editable panel (`{settings, characters}`) is passed through untouched by
 * `getState()`: the page's first-launch migration reads it out of the DM Screen save, and old panel data
 * is never deleted.
 */
export class PartyTracker extends DmScreenPanelAppBase {
	/** Roster used by new panels; tests swap it for a fake. */
	static roster = PartyRosterStore;

	constructor (...args) {
		super(...args);
		this._roster = PartyTracker.roster;
		this._wrpPanel = null;
		this._unsubscribe = null;
	}

	_getPanelElement (board, state) {
		this._wrpPanel = ee`<div class="ve-w-100 ve-h-100 dm-party__root dm-party__root--ro dm__panel-bg dm__data-anchor"></div>`;

		if (!_lastAnnounced.has(board)) _lastAnnounced.set(board, getRosterSignature(this._roster?.get()));
		this._unsubscribe = this._roster?.subscribe?.(envelope => this._onRosterChange(envelope)) || null;

		this._render(this._roster?.get() ?? null);
		return this._wrpPanel;
	}

	_onRosterChange (envelope) {
		this._render(envelope);

		const sig = getRosterSignature(envelope);
		if (_lastAnnounced.get(this._board) === sig) return;
		_lastAnnounced.set(this._board, sig);
		this._board?.fireBoardEvent?.({type: "partyTrackerUpdate", payload: {roster: envelope}});
	}

	_render (envelope) {
		if (!this._wrpPanel) return;
		const model = getRosterPanelModel(envelope, {legacyCount: this.getLegacyCharacterCount()});
		this._wrpPanel.innerHTML = getRosterPanelHtml(model, {conditionColors: globalThis.Parser?.CONDITION_TO_COLOR});
		this._bindConditionHovers();
	}

	/** Condition pills show their Conditions & Diseases hover, as they did on the old panel. */
	_bindConditionHovers () {
		if (typeof Renderer === "undefined" || typeof UrlUtil === "undefined") return;
		this._wrpPanel.querySelectorAll("[data-pt-cond]").forEach(ele => {
			const name = ele.dataset.ptCond;
			const source = ele.dataset.ptCondSource;
			const page = UrlUtil.PG_CONDITIONS_DISEASES;
			const hash = UrlUtil.URL_TO_HASH_BUILDER[page]({name, source});
			ele.addEventListener("mouseover", evt => Renderer.hover.pHandleLinkMouseOver(evt, ele, {isSpecifiedLinkData: true, page, source, hash}).then(null));
			ele.addEventListener("mousemove", evt => Renderer.hover.handleLinkMouseMove(evt, ele));
			ele.addEventListener("mouseleave", evt => Renderer.hover.handleLinkMouseLeave(evt, ele));
		});
	}

	onDestroy () {
		this._unsubscribe?.();
		this._unsubscribe = null;
	}

	/** The old panel's saved state, unchanged (see class doc). */
	getState () {
		return this._savedState ?? {};
	}

	getLegacyCharacterCount () {
		const chars = this._savedState?.characters;
		return Array.isArray(chars) ? chars.length : 0;
	}

	/** Characters saved in this panel before the Party Tracker moved to its own page. */
	getLegacyCharacters () {
		const chars = this._savedState?.characters;
		if (!Array.isArray(chars)) return [];
		return chars.map(c => PartyTrackerCharacterSerializer.deserialize(c));
	}
}
