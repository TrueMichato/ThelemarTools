import {PANEL_TYP_PARTY_TRACKER} from "./dmscreen-consts.js";
import {PartyRosterStore} from "../partytracker/partytracker-roster.js";

export class DmScreenUtil {
	static getPanelApps ({board, type}) {
		return board.getPanelsByType(type)
			.flatMap(it => it.tabDatas.filter(td => td.type === type).map(td => td.panelApp));
	}

	/**
	 * The party, for other panels (e.g. the Initiative Tracker's "Import from Party Tracker").
	 * A legacy Party Tracker panel on the board wins; without one, the characters come from the shared
	 * `partyRoster.v1` roster the standalone Party Tracker page publishes. Callers use `name` (both shapes
	 * have it); roster characters are the contract shape, not the panel's.
	 */
	static getPartyTrackerCharacters ({board, roster = PartyRosterStore}) {
		const apps = this.getPanelApps({board, type: PANEL_TYP_PARTY_TRACKER});
		if (apps.length) return apps.flatMap(app => app.getCharacters?.() || []);
		return roster?.get()?.characters || [];
	}

	/* -------------------------------------------- */

	static async pGetScaledCreature ({name, source, scaledCr, scaledSummonSpellLevel, scaledSummonClassLevel}) {
		const mon = await DataLoader.pCacheAndGet(
			UrlUtil.PG_BESTIARY,
			source,
			UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_BESTIARY]({name: name, source: source}),
		);

		if (scaledCr == null && scaledSummonSpellLevel == null && scaledSummonClassLevel == null) return mon;

		if (scaledCr != null) return ScaleCreature.scale(mon, scaledCr);
		if (scaledSummonSpellLevel != null) return ScaleSpellSummonedCreature.scale(mon, scaledCr);
		if (scaledSummonClassLevel != null) return ScaleClassSummonedCreature.scale(mon, scaledCr);

		throw new Error(`Should never occur!`);
	}
}
