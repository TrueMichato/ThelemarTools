/**
 * The Party Tracker's binding of the shared page-theme model (js/shared/page-themes.js).
 *
 * The seven theme ids, their validation and the storage/apply logic are shared with the Journey Tracker and the
 * Encounter Workspace; this file only chooses the Party Tracker's storage key and root attribute, and adds the picker's
 * copy and preview swatches. The colours themselves live in scss/includes/partytracker-themes.scss.
 */
import {PAGE_THEMES, PAGE_THEME_DEFAULT, createPageThemeModel} from "../shared/page-themes.js";

export const PT_THEME_STORAGE_KEY = "partyTracker.theme";

/** `data-pt-theme` on #pt-root; absent means the default ("Lamp-lit") theme. */
export const themeModel = createPageThemeModel({storageKey: PT_THEME_STORAGE_KEY, datasetKey: "ptTheme"});

export const PT_THEME_DEFAULT = PAGE_THEME_DEFAULT;

/** Picker copy and `[surface, accent, highlight]` swatches per mode, from the approved mockup. */
const PT_THEME_COPY = {
	default: {name: "Lamp-lit", desc: "Warm umber and parchment under one indigo hand. The default.", day: ["#fffcf6", "#6366f1", "#e7b58a"], night: ["#211c17", "#7681f5", "#e7b58a"]},
	thelemar: {desc: "The Traveler's Guide's sea-teal and gilt, with Illrigger crimson for blood.", day: ["#f9fbfa", "#005e66", "#d9b257"], night: ["#0e1a1b", "#4fb9c1", "#d9b257"]},
	parchment: {desc: "Vellum and iron-gall ink, lapis and gilt: a classic tabletop page.", day: ["#fbf6ea", "#2c4c8c", "#d8b062"], night: ["#201913", "#8fa9e0", "#e6c27e"]},
	forest: {desc: "Pine and leaf on lichen, with an oiled-bark warmth.", day: ["#f8faf4", "#2d5f3f", "#d6b07a"], night: ["#121813", "#7cc796", "#d9b47a"]},
	arcane: {desc: "Grimoire violet with a teal ward-glow.", day: ["#fdfcff", "#6a3fcf", "#7fd3cc"], night: ["#161129", "#a68cff", "#62e0d3"]},
	forge: {desc: "Ember on cold iron, with quench-steel highlights.", day: ["#faf8f5", "#b23a0b", "#a9bfd3"], night: ["#171413", "#f07f3f", "#a9c6e0"]},
	contrast: {desc: "Pure grounds, heavy rules and maximum text contrast.", day: ["#ffffff", "#0037c8", "#ffd34d"], night: ["#000000", "#8fb8ff", "#ffd34d"]},
};

/** The shared themes, in shared order, with the Party Tracker's names and descriptions. */
export const PT_THEMES = Object.freeze(PAGE_THEMES.map(({id, label, description}) => {
	const copy = PT_THEME_COPY[id] || {};
	return Object.freeze({
		id,
		name: copy.name || label,
		desc: copy.desc || description,
		swatches: Object.freeze({day: Object.freeze([...(copy.day || [])]), night: Object.freeze([...(copy.night || [])])}),
	});
}));

export const themeRoot = (doc = globalThis.document) => doc?.getElementById("pt-root") ?? null;
