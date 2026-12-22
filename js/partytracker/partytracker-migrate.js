/* ==============================================================================================
 * Party Tracker — one-time migration from the DM Screen panel.
 *
 * Before the standalone page, the party lived inside DM Screen "Party Tracker" panels (type 22),
 * saved in the DM Screen board save (`StorageUtil` key `DMSCREEN_STORAGE`). When the new store is
 * empty, PartyTrackerStore uses these helpers to find those parties and import one.
 *
 * Read-only: the DM Screen save is never changed. Pure: no StorageUtil, no DOM, no site globals.
 * ============================================================================================== */

/** DM Screen panel type of the Party Tracker panel (`PANEL_TYP_PARTY_TRACKER` in dmscreen-consts.js). */
export const DMSCREEN_PARTY_PANEL_TYPE = 22;

/** The DM Screen board save key (`VeCt.STORAGE_DMSCREEN`). */
export const DMSCREEN_STORAGE_KEY = "DMSCREEN_STORAGE";

const isObj = v => v != null && typeof v === "object" && !Array.isArray(v);
const asObj = v => (isObj(v) ? v : {});
const asArr = v => (Array.isArray(v) ? v : []);
const asStr = v => (typeof v === "string" ? v : "");

/**
 * @typedef {object} LegacyPartyPanel
 * @property {string} sourcePath  Where it lives in the save, e.g. "sls/1/ps/3/a/0".
 * @property {string} where       Human description, e.g. "Board · panel 4 (tab 1)".
 * @property {string} slotId      Save-slot id ("" for a save without slots).
 * @property {string} slotLabel   Save-slot name.
 * @property {boolean} exiled     True when the panel sits in the exile sidebar.
 * @property {string|null} title  The panel's custom title, if renamed.
 * @property {Array<object>} characters  Serialized (compressed-key) characters, as stored.
 * @property {object|null} settings      Serialized settings, as stored.
 */

/**
 * Every Party Tracker panel in a DM Screen save: every slot, whole panels and tabs, board and exiled.
 * Legacy saves without slots (`ps`/`ex` at the top level) are read too.
 * @param {object|string|null|undefined} dmScreenSave The `DMSCREEN_STORAGE` value (object or JSON text).
 * @returns {LegacyPartyPanel[]} In save order.
 */
export function extractLegacyPartyPanels (dmScreenSave) {
	let save = dmScreenSave;
	if (typeof save === "string") {
		try { save = JSON.parse(save); } catch { return []; }
	}
	if (!isObj(save)) return [];

	const out = [];
	const slots = isObj(save.sls)
		? Object.entries(save.sls).map(([id, sl]) => ({id, sl: asObj(sl), path: `sls/${id}`}))
		: [{id: "", sl: save, path: ""}];

	for (const {id, sl, path} of slots) {
		const slotLabel = asStr(sl.n).trim() || (id ? `Save slot ${id}` : "Board");
		const walk = (list, key, exiled) => {
			asArr(list).forEach((panel, ixPanel) => {
				if (!isObj(panel)) return;
				const panelPath = `${path ? `${path}/` : ""}${key}/${ixPanel}`;
				const where = `${slotLabel} · ${exiled ? "exiled panel" : "panel"} ${ixPanel + 1}`;
				/* A tabbed panel repeats its active tab's content at the top level; read the tabs only. */
				if (Array.isArray(panel.a)) {
					panel.a.forEach((tab, ixTab) => {
						if (isObj(tab) && tab.t === DMSCREEN_PARTY_PANEL_TYPE) {
							out.push(_ref({sourcePath: `${panelPath}/a/${ixTab}`, where: `${where} (tab ${ixTab + 1})`, tab, slotId: id, slotLabel, exiled}));
						}
					});
					return;
				}
				if (panel.t === DMSCREEN_PARTY_PANEL_TYPE) out.push(_ref({sourcePath: panelPath, where, tab: panel, slotId: id, slotLabel, exiled}));
			});
		};
		walk(sl.ps, "ps", false);
		walk(sl.ex, "ex", true);
	}
	return out;
}

function _ref ({sourcePath, where, tab, slotId, slotLabel, exiled}) {
	const state = asObj(tab.s);
	const title = asStr(tab.r).trim();
	return {
		sourcePath,
		where,
		slotId,
		slotLabel,
		exiled,
		title: title && title !== "Party Tracker" ? title : null,
		characters: asArr(state.characters).filter(isObj),
		settings: isObj(state.settings) ? state.settings : null,
	};
}

/**
 * @typedef {object} LegacyPartyCandidate
 * @property {string} id              Stable id for the chooser ("party-1", …).
 * @property {string} label           e.g. "Aria, Bram, Cole (3) — Board · panel 2".
 * @property {string[]} names         Character names, in order.
 * @property {number} count           Number of characters.
 * @property {Array<object>} characters  Serialized characters (from the first panel holding this party).
 * @property {object|null} settings   Serialized settings (from the same panel).
 * @property {LegacyPartyPanel[]} panels  Every panel holding this same party.
 */

/**
 * Group the panels into distinct parties. Panels holding identical character data (a copied panel, the
 * same board in two save slots) are one party. Panels with no characters are dropped.
 * @param {LegacyPartyPanel[]} panels
 * @returns {LegacyPartyCandidate[]} In first-seen order.
 */
export function groupLegacyParties (panels) {
	const bySig = new Map();
	for (const p of panels || []) {
		if (!p?.characters?.length) continue;
		const sig = JSON.stringify(p.characters);
		const hit = bySig.get(sig);
		if (hit) {
			hit.panels.push(p);
			continue;
		}
		bySig.set(sig, {panels: [p], characters: p.characters, settings: p.settings});
	}
	return [...bySig.values()].map((g, ix) => {
		const names = g.characters.map(c => asStr(c.n).trim() || "Unnamed");
		const first = g.panels[0];
		const named = first.title ? `“${first.title}”, ${first.where}` : first.where;
		const more = g.panels.length > 1 ? ` (+${g.panels.length - 1} more)` : "";
		return {
			id: `party-${ix + 1}`,
			label: `${names.join(", ")} (${names.length}) — ${named}${more}`,
			names,
			count: names.length,
			characters: g.characters,
			settings: g.settings,
			panels: g.panels,
		};
	});
}

/** All distinct legacy parties in a DM Screen save. */
export function findLegacyParties (dmScreenSave) {
	return groupLegacyParties(extractLegacyPartyPanels(dmScreenSave));
}

/**
 * Default chooser, used when the page supplies none (tests, headless): the largest party, earliest on
 * a tie. The page replaces this with a dialog. A chooser may return a candidate, its id, or null to skip.
 * @param {LegacyPartyCandidate[]} candidates At least two.
 * @returns {Promise<LegacyPartyCandidate>}
 */
export async function defaultChooseParty (candidates) {
	return candidates.reduce((best, c) => (c.count > best.count ? c : best), candidates[0]);
}
