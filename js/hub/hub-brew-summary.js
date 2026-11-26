// Pure, dependency-free description of a campaign brew bundle: which sources it provides and how many
// entities each one contributes. Shared by the BFF (version listings) and the Campaign content panel
// (personal-brew publish preview), so both describe the same bundle identically.

function getBrewDocBody (doc) {
	if (doc?.body && typeof doc.body === "object" && !Array.isArray(doc.body)) return doc.body;
	return null;
}

export function getCampaignBrewSourceSummary (brewDocs) {
	const byKey = new Map();
	const getEntry = source => {
		const key = source.toLowerCase();
		if (!byKey.has(key)) byKey.set(key, {source, name: null, entityCount: 0});
		return byKey.get(key);
	};
	for (const doc of Array.isArray(brewDocs) ? brewDocs : []) {
		const body = getBrewDocBody(doc);
		if (!body) continue;
		for (const meta of Array.isArray(body._meta?.sources) ? body._meta.sources : []) {
			if (typeof meta?.json !== "string" || !meta.json.trim()) continue;
			const entry = getEntry(meta.json.trim());
			if (!entry.name && typeof meta.full === "string" && meta.full.trim()) entry.name = meta.full.trim();
		}
		for (const [key, value] of Object.entries(body)) {
			if (key.startsWith("_") || !Array.isArray(value)) continue;
			for (const entity of value) {
				if (typeof entity?.source !== "string" || !entity.source.trim()) continue;
				getEntry(entity.source.trim()).entityCount += 1;
			}
		}
	}
	return [...byKey.values()].sort((a, b) => a.source.localeCompare(b.source, "en", {sensitivity: "base"}));
}

export function getCampaignBrewEntityCount (brewDocs) {
	return getCampaignBrewSourceSummary(brewDocs).reduce((total, source) => total + source.entityCount, 0);
}
