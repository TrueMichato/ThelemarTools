import type {Page} from "@playwright/test";

export interface CharacterFixture {
	id: string;
	name: string;
	// Allow any additional character properties
	[key: string]: unknown;
}

/**
 * Clear all character data from storage before page load.
 * Clears both localStorage and IndexedDB (localforage) entries.
 */
export async function clearCharacterStorage (page: Page): Promise<void> {
	const localKeys = ["charsheet-characters", "charsheet-current-character", "charsheet-reopen-last-character", "charsheet-last-character-id"];
	// Clear the current document immediately, then install a one-shot init
	// guard for the next navigation. Without the guard, every page reload in a
	// persistence test would erase the character before the app can load it.
	await page.evaluate(keys => {
		sessionStorage.removeItem("__charsheet_test_storage_cleared");
		for (const key of keys) localStorage.removeItem(key);
		try {
			const req = indexedDB.deleteDatabase("localforage");
			req.onerror = () => {};
		} catch { /* ignore */ }
	}, localKeys).catch(() => {});
	await page.addInitScript(keys => {
		if (sessionStorage.getItem("__charsheet_test_storage_cleared")) return;
		sessionStorage.setItem("__charsheet_test_storage_cleared", "1");
		for (const key of keys) localStorage.removeItem(key);
		// Clear IndexedDB (localforage) — the app actual storage backend
		try {
			const req = indexedDB.deleteDatabase("localforage");
			req.onerror = () => {};
		} catch { /* ignore */ }
	}, localKeys);
}

/**
 * Get the current character data from the page's runtime state
 */
export async function getCurrentCharacterFromPage (page: Page): Promise<Record<string, unknown> | null> {
	return await page.evaluate(() => {
		// Access the app's character sheet state if available
		const cs = (window as any).charSheet;
		if (cs?._state) {
			return cs._state.toJson?.() || cs._state._state || null;
		}
		return null;
	});
}
