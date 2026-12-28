import {PANEL_TYP_PARTY_TRACKER} from "./dmscreen-consts.js";
import {PartyRosterStore, getPresentPartyMembers} from "../partytracker/partytracker-roster.js";

export class DmScreenUtil {
	static getPanelApps ({board, type}) {
		return board.getPanelsByType(type)
			.flatMap(it => it.tabDatas.filter(td => td.type === type).map(td => td.panelApp));
	}

	/**
	 * The party, for other panels (e.g. the Initiative Tracker's "Import from Party Tracker").
	 * The shared `partyRoster.v1` roster, written by the standalone Party Tracker page, is the source of
	 * truth whenever it exists (even with no characters). Only without a roster do the characters saved in
	 * legacy Party Tracker panels on the board stand in. Callers use `name`, which both shapes have;
	 * roster characters are the contract shape, legacy ones the old panel's.
	 */
	static getPartyTrackerCharacters ({board, roster = PartyRosterStore}) {
		const envelope = roster?.get() ?? null;
		if (envelope) return getPresentPartyMembers(envelope.characters);
		return getPresentPartyMembers(this.getPanelApps({board, type: PANEL_TYP_PARTY_TRACKER})
			.flatMap(app => app.getLegacyCharacters?.() || []));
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
