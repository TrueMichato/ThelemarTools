import {DmScreenPanelAppBase} from "./panels/dmscreen-panelapp-base.js";

export const JOURNEY_TRACKER_PAGE = "journeytracker.html";

/**
 * Stand-in for the retired DM Screen Journey Tracker panel (type 23).
 *
 * The Journey Tracker now lives on its own page. Boards saved with the old panel load this card in its
 * place. The panel's saved state is never read or rewritten here: `getState` hands back the exact object
 * the board loaded, so it round-trips unchanged and the new page can still import it
 * (see `js/journeytracker/journeytracker-migrate.js`).
 */
export class JourneyTrackerSignpost extends DmScreenPanelAppBase {
	getState () { return this._savedState; }

	_getPanelElement () {
		return ee`<div class="ve-w-100 ve-h-100 dm__panel-bg ve-flex-vh-center ve-p-3 ve-overflow-y-auto">
			<div class="ve-flex-col ve-flex-v-center ve-text-center" style="max-width: 32rem;">
				<div class="ve-bold ve-mb-2">The Journey Tracker has moved to its own page</div>
				<div class="ve-mb-3 ve-muted">Your journey from this panel will be imported automatically when you open it there. Nothing here has been deleted.</div>
				<a class="ve-btn ve-btn-primary" href="${JOURNEY_TRACKER_PAGE}" target="_blank" rel="noopener noreferrer">Open the Journey Tracker</a>
			</div>
		</div>`;
	}
}
