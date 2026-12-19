/**
 * Shared page colour themes: the palette list and a per-page model. A theme is a per-device view preference — one
 * `localStorage` key and one `data-*` attribute on the page root. It is never part of a page's saved data or undo.
 * Day/night is not a theme: it follows the site's night mode (`.ve-night-mode`, set by js/styleswitch.js).
 *
 * Each page keeps its own choice: it passes its own storage key and dataset key to `createPageThemeModel`, so two pages
 * never share or overwrite each other's theme. The colours for new pages live in scss/includes/_page-themes.scss; the
 * Encounter Workspace keeps its own hand-tuned tokens in encounterworkspace-cockpit-themes.scss over the same ids.
 *
 * No imports, so a page entry point can apply the stored theme before it first paints.
 */

export const PAGE_THEME_DEFAULT = "default";

// The descriptions are the Encounter Workspace's original copy (its picker tooltips), kept verbatim.
export const PAGE_THEMES = Object.freeze([
	{id: "default", label: "Default", description: "Slate and indigo — the cockpit's standard look."},
	{id: "thelemar", label: "Thelemar", description: "The Traveler's Guide's sea-teal and gilt, with Illrigger crimson for blood."},
	{id: "parchment", label: "Parchment", description: "Vellum and iron-gall ink, lapis and gilt — a classic tabletop page."},
	{id: "forest", label: "Forest", description: "Pine and leaf on lichen, with an oiled-bark turn."},
	{id: "arcane", label: "Arcane", description: "Grimoire violet with a teal ward-glow for the turn."},
	{id: "forge", label: "Forge", description: "Ember on cold iron, with a quench-steel turn."},
	{id: "contrast", label: "High contrast", description: "Pure grounds, heavy rules and maximum text contrast."},
].map(it => Object.freeze(it)));

const THEME_IDS = new Set(PAGE_THEMES.map(it => it.id));

export const isPageTheme = id => typeof id === "string" && THEME_IDS.has(id);

export const getPageThemeMeta = id => PAGE_THEMES.find(it => it.id === id) || PAGE_THEMES[0];

const getStorage = storage => {
	if (storage !== undefined) return storage;
	try {
		return globalThis.localStorage || null;
	} catch {
		return null;
	}
};

/**
 * @param {object} opts
 * @param {string} opts.storageKey `localStorage` key holding this page's choice, e.g. "ewc-theme".
 * @param {string} opts.datasetKey camelCase `dataset` key on the page root, e.g. "ewcTheme" for `data-ewc-theme`.
 */
export const createPageThemeModel = ({storageKey, datasetKey} = {}) => {
	if (typeof storageKey !== "string" || !storageKey) throw new Error("createPageThemeModel: storageKey must be a non-empty string");
	if (typeof datasetKey !== "string" || !/^[a-z][a-zA-Z0-9]*$/.test(datasetKey)) throw new Error("createPageThemeModel: datasetKey must be a camelCase dataset key");

	/** The stored theme id, or the default when nothing valid is stored or storage is unavailable. */
	const getStored = storage => {
		try {
			const id = getStorage(storage)?.getItem(storageKey);
			return isPageTheme(id) ? id : PAGE_THEME_DEFAULT;
		} catch {
			return PAGE_THEME_DEFAULT;
		}
	};

	/** Persist a theme id; the default is stored as "no preference". Returns false when storage refused it. */
	const setStored = (id, storage) => {
		if (!isPageTheme(id)) return false;
		try {
			const store = getStorage(storage);
			if (!store) return false;
			if (id === PAGE_THEME_DEFAULT) store.removeItem(storageKey);
			else store.setItem(storageKey, id);
			return true;
		} catch {
			return false;
		}
	};

	/** Set the theme attribute on the page root; the default theme carries no attribute. Returns the applied id. */
	const apply = (root, id) => {
		const next = isPageTheme(id) ? id : PAGE_THEME_DEFAULT;
		if (!root) return next;
		if (next === PAGE_THEME_DEFAULT) delete root.dataset[datasetKey];
		else root.dataset[datasetKey] = next;
		return next;
	};

	return Object.freeze({
		storageKey,
		datasetKey,
		attribute: `data-${datasetKey.replace(/[A-Z]/g, ch => `-${ch.toLowerCase()}`)}`,
		getStored,
		setStored,
		apply,
	});
};
