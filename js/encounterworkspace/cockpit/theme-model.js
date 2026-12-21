/**
 * Cockpit colour themes — a per-device view preference (⋯ menu → Theme). A theme is only a `data-ewc-theme`
 * attribute on the cockpit root; scss/includes/encounterworkspace-cockpit-themes.scss swaps the `--ewc-*` tokens
 * for it in both day and night mode. Never part of the encounter save or undo.
 *
 * A thin wrapper over the shared page-theme model (js/shared/page-themes.js), bound to the cockpit's own storage key
 * and attribute. Neither module has other imports, so the entry point can apply the stored theme before it un-hides
 * the cockpit.
 */
import {PAGE_THEMES, PAGE_THEME_DEFAULT, createPageThemeModel, getPageThemeMeta, isPageTheme} from "../../shared/page-themes.js";

export const COCKPIT_THEME_DEFAULT = PAGE_THEME_DEFAULT;
export const COCKPIT_THEME_STORAGE_KEY = "ewc-theme";

export const COCKPIT_THEMES = PAGE_THEMES;

const MODEL = createPageThemeModel({storageKey: COCKPIT_THEME_STORAGE_KEY, datasetKey: "ewcTheme"});

export const isCockpitTheme = isPageTheme;

export const getCockpitThemeMeta = getPageThemeMeta;

/** The stored theme id, or the default when nothing valid is stored or storage is unavailable. */
export const getStoredCockpitTheme = storage => MODEL.getStored(storage);

/** Persist a theme id; the default is stored as "no preference". Returns false when storage refused it. */
export const setStoredCockpitTheme = (id, storage) => MODEL.setStored(id, storage);

/** Set the theme attribute on the cockpit root; the default theme carries no attribute. Returns the applied id. */
export const applyCockpitTheme = (root, id) => MODEL.apply(root, id);
