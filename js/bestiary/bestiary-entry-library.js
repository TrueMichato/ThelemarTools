import {BestiaryQuickActionsStructuredEditor} from "./bestiary-quick-actions-structured.js";

export const CREATURE_ENTRY_SECTIONS = Object.freeze({
	action: "Actions",
	bonus: "Bonus Actions",
	reaction: "Reactions",
	trait: "Traits",
});

export function getCreatureEntryLibrary ({creatures, getVersions = mon => DataUtil.monster.getVersions(mon), isExcluded = mon => ExcludeUtil.isInitialised && ExcludeUtil.isExcluded(UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_BESTIARY](mon), "monster", mon.source, {isNoCount: true})}) {
	const entries = [];
	const warnings = [];
	for (const [loadspace, monsters] of Object.entries(creatures)) {
		if (!Array.isArray(monsters)) throw new Error(`${loadspace} creatures must be an array.`);
		monsters.forEach((original, occurrence) => {
			// Site lists attach DOM/filter caches to loaded creatures, outside source data.
			const base = structuredClone(Object.fromEntries(Object.entries(original).filter(([key]) => !key.startsWith("_") || ["_copy", "_versions", "_version"].includes(key))));
			base.__prop ||= "monster";
			for (const [version, mon] of [base, ...getVersions(base)].entries()) {
				if (isExcluded(mon)) continue;
				const hash = UrlUtil.URL_TO_HASH_BUILDER[UrlUtil.PG_BESTIARY](mon);
				for (const prop of Object.keys(CREATURE_ENTRY_SECTIONS)) {
					if (mon[prop] == null) continue;
					if (!Array.isArray(mon[prop])) {
						warnings.push(`${mon.name} (${mon.source}): ${prop} must be an array.`);
						continue;
					}
					mon[prop].forEach((entry, index) => {
						try {
							BestiaryQuickActionsStructuredEditor.validateOrdinaryEntry(entry);
							const sourceLabel = `${Parser.sourceJsonToFull(mon.source)} (${Parser.sourceJsonToAbv(mon.source)}; ${mon.source})`;
							entries.push({
								id: `${loadspace}:${hash}:${occurrence}:${version}:${prop}:${index}`,
								prop,
								creature: mon.name,
								source: mon.source,
								sourceLabel,
								page: mon.page,
								entry: structuredClone(entry),
								searchText: `${entry.name} ${mon.name} ${sourceLabel} ${JSON.stringify(entry.entries)}`.toLowerCase(),
							});
						} catch (e) {
							warnings.push(`${mon.name} (${mon.source}), ${entry?.name || `${prop} ${index + 1}`}: ${e.message}`);
						}
					});
				}
			}
		});
	}
	entries.sort((a, b) => a.entry.name.localeCompare(b.entry.name) || a.creature.localeCompare(b.creature) || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));
	return {entries, warnings};
}

export async function pLoadCreatureEntryLibrary () {
	const loadInstalled = async (util, label) => {
		if (!util?.pGetBrewProcessed || !util?.pGetBrew) throw new Error(`${label} loader is unavailable.`);
		const [processed, documents] = await Promise.all([util.pGetBrewProcessed(), util.pGetBrew()]);
		if (!processed || typeof processed !== "object" || Array.isArray(processed) || (processed.monster != null && !Array.isArray(processed.monster))) throw new Error(`${label} creature data is malformed.`);
		if (!Array.isArray(documents)) throw new Error(`${label} installed documents are unavailable.`);
		if (!processed.monster?.length && documents.some(doc => doc.body?.monster?.length)) throw new Error(`${label} contains installed creatures, but they could not be processed. Reload after correcting the source.`);
		return processed.monster || [];
	};
	const load = async (label, fn) => {
		try { return await fn(); } catch (e) { throw new Error(`Could not load ${label}: ${e.message}`, {cause: e}); }
	};
	const [site, prerelease, brew] = await Promise.all([
		load("site creatures", async () => {
			await DataLoader.pCacheAndGetAllSite("monsterTemplate");
			return DataUtil.monster.pLoadAll();
		}),
		load("prerelease creatures", () => loadInstalled(globalThis.PrereleaseUtil, "Prerelease")),
		load("homebrew creatures", () => loadInstalled(globalThis.BrewUtil2, "Homebrew")),
	]);
	return getCreatureEntryLibrary({creatures: {site, prerelease, brew}});
}

export function getCreatureEntryMatches ({entries, query = "", prop = "", source = "", page = 0}) {
	const term = query.trim().toLowerCase();
	const matches = entries.filter(it => (!prop || it.prop === prop) && (!source || it.source === source) && (!term || it.searchText.includes(term)));
	const pages = Math.max(1, Math.ceil(matches.length / 50));
	const currentPage = Math.max(0, Math.min(page, pages - 1));
	return {total: matches.length, pages, page: currentPage, rows: matches.slice(currentPage * 50, (currentPage + 1) * 50)};
}
