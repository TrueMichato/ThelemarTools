import {
	getAllowedByRulesSummary,
	getBrewPublishDocs,
	getBrewPublishEffectText,
	getBrewUploadEffectText,
	getBrowserBrewCandidates,
	getCampaignBrewStatusText,
	getSiteBrewEntries,
} from "../../../js/hub/hub-campaign-content-panel.js";

const brewBody = (source, {full = null, spells = 0, items = 0} = {}) => ({
	_meta: {sources: [{json: source, ...(full ? {full} : {})}]},
	...(spells ? {spell: Array.from({length: spells}, (_, ix) => ({name: `Spell ${ix}`, source}))} : {}),
	...(items ? {item: Array.from({length: items}, (_, ix) => ({name: `Item ${ix}`, source}))} : {}),
});

describe("Campaign content panel model", () => {
	it("names every site-index brew served to all visitors", () => {
		expect(getSiteBrewEntries({toImport: [
			"https://raw.githubusercontent.com/TheGiddyLimit/homebrew/refs/heads/master/book/MCDM%20Productions%3B%20Arcadia%20Issue%201.json",
			"TravelersGuidetoThelemar.json",
			"complete_crafter.json",
		]})).toEqual([
			{name: "complete_crafter", filename: "complete_crafter.json"},
			{name: "MCDM Productions; Arcadia Issue 1", filename: "MCDM Productions; Arcadia Issue 1.json"},
			{name: "TravelersGuidetoThelemar", filename: "TravelersGuidetoThelemar.json"},
		]);
		expect(getSiteBrewEntries(null)).toEqual([]);
		expect(getSiteBrewEntries({toImport: [42, "", "https://example.test/"]})).toEqual([]);
	});

	it("describes the active campaign homebrew in the same plain words as the campaign side rail", () => {
		expect(getCampaignBrewStatusText({brewBundle: null})).toBe("No campaign homebrew · official books and site homebrew only");
		expect(getCampaignBrewStatusText({brewBundle: {
			version: 3,
			manifest: {documentCount: 2},
			content: [{head: {filename: "a.json"}, body: brewBody("ABC", {spells: 2})}, {head: {filename: "b.json"}, body: brewBody("DEF")}],
		}})).toBe("Campaign homebrew active: 2 documents (version 3)");
		// Without a manifest count the bundle's documents are counted, never its sources.
		expect(getCampaignBrewStatusText({brewBundle: {
			version: 1,
			content: [{head: {filename: "a.json"}, body: {...brewBody("ABC", {spells: 2}), _meta: {sources: [{json: "ABC"}, {json: "XYZ"}]}}}],
		}})).toBe("Campaign homebrew active: 1 document (version 1)");
	});

	it("summarises what the active rules allow without implying restrictions that do not exist", () => {
		expect(getAllowedByRulesSummary({rulesVersion: null})).toEqual([
			{label: "Sources", value: "Every available source"},
			{label: "Editions", value: "2014 and 2024"},
			{label: "Species", value: "Every available species"},
		]);
		expect(getAllowedByRulesSummary({rulesVersion: {contentPolicy: {
			version: 1,
			sources: ["PHB", "TGX"],
			species: ["Human|PHB", "Elf (High)|PHB"],
			editions: ["2014"],
		}}})).toEqual([
			{label: "Sources", value: "Only PHB and TGX"},
			{label: "Editions", value: "2014 only"},
			{label: "Species", value: "Only 2 selected species"},
		]);
	});

	it("classifies personal browser homebrew without importing anything", () => {
		const storedBrews = [
			{head: {docIdLocal: "doc-site", filename: "MCDM Productions; Arcadia Issue 1.json", url: "https://raw.githubusercontent.com/x/MCDM%20Productions%3B%20Arcadia%20Issue%201.json"}, body: brewBody("Ar1", {items: 4})},
			{head: {docIdLocal: "doc-new", filename: "knights.json"}, body: brewBody("KNT", {full: "Knights of the Vale", spells: 2, items: 1})},
			{head: {docIdLocal: "doc-active", filename: "old.json"}, body: brewBody("OLD", {spells: 1})},
			{head: {docIdLocal: "doc-empty", filename: "empty.json"}, body: {_meta: {}}},
			{head: null, body: brewBody("BAD")},
			"not a brew",
		];
		const candidates = getBrowserBrewCandidates({
			storedBrews,
			siteBrewEntries: [{name: "MCDM Productions; Arcadia Issue 1", filename: "MCDM Productions; Arcadia Issue 1.json"}],
			availableSources: ["PHB", "Ar1", "old"],
		});
		expect(candidates.map(({id, name, status, entityCount, sources}) => ({id, name, status, entityCount, sources}))).toEqual([
			{id: "doc-site", name: "MCDM Productions; Arcadia Issue 1", status: "site", entityCount: 4, sources: [{source: "Ar1", name: null, entityCount: 4}]},
			{id: "doc-new", name: "Knights of the Vale", status: "publishable", entityCount: 3, sources: [{source: "KNT", name: "Knights of the Vale", entityCount: 3}]},
			{id: "doc-active", name: "old", status: "available", entityCount: 1, sources: [{source: "OLD", name: null, entityCount: 1}]},
			{id: "doc-empty", name: "empty", status: "empty", entityCount: 0, sources: []},
		]);
		expect(storedBrews[1].head).toEqual({docIdLocal: "doc-new", filename: "knights.json"});
	});

	it("publishes the reviewed selection as a new bundle that keeps unrelated active documents", () => {
		const activeDocs = [
			{head: {filename: "keep.json"}, body: brewBody("KEEP", {spells: 1})},
			{head: {filename: "knights-v1.json"}, body: brewBody("KNT", {spells: 1})},
		];
		const candidates = getBrowserBrewCandidates({
			storedBrews: [
				{head: {docIdLocal: "a", filename: "knights.json", url: "https://example.test/k.json", docIdLocal_private: "x"}, body: brewBody("KNT", {spells: 2})},
				{head: {docIdLocal: "b", filename: "other.json"}, body: brewBody("OTH", {items: 1})},
			],
		});
		const {brewDocs, replacedSources} = getBrewPublishDocs({activeDocs, candidates: candidates.filter(it => it.id === "a")});
		expect(brewDocs).toEqual([
			{head: {filename: "keep.json"}, body: activeDocs[0].body},
			{head: {filename: "knights.json"}, body: candidates[0].doc.body},
		]);
		expect(replacedSources).toEqual(["KNT"]);
		expect(getBrewPublishDocs({activeDocs: null, candidates: []}).brewDocs).toEqual([]);
	});

	it("states before publishing that the browser picker adds to the active campaign homebrew", () => {
		const context = {brewBundle: {version: 2, manifest: {documentCount: 3}}};
		const versions = [{version: 1}, {version: 3}, {version: 2}];
		expect(getBrewPublishEffectText({context, versions, selectedCount: 2})).toBe(
			"Publishing adds the 2 selected homebrews to the active campaign homebrew (version 2 → 4). Everything already published stays, except an older copy of a selected source, which is replaced.",
		);
		expect(getBrewPublishEffectText({context, versions: undefined, selectedCount: 1}))
			.toContain("Publishing adds the 1 selected homebrew to the active campaign homebrew (version 2 → a new version).");
		expect(getBrewPublishEffectText({context: {brewBundle: null}, versions: [{version: 1}], selectedCount: 1})).toBe(
			"Publishing creates campaign homebrew version 2 from the 1 selected homebrew. No campaign homebrew is active now, so nothing is removed.",
		);
	});

	it("states before publishing that a JSON upload replaces the entire active campaign homebrew", () => {
		const context = {brewBundle: {version: 2, manifest: {documentCount: 3}}};
		expect(getBrewUploadEffectText({context, versions: [{version: 1}, {version: 2}]})).toBe(
			"Uploading replaces the entire active campaign homebrew (version 2, 3 documents) with this file as version 3. Documents not in the file are removed from the active campaign homebrew; version 2 stays available to activate again.",
		);
		expect(getBrewUploadEffectText({context: {brewBundle: {version: 1, manifest: {documentCount: 1}}}, versions: null}))
			.toContain("(version 1, 1 document) with this file as a new version.");
		expect(getBrewUploadEffectText({context: {brewBundle: null}, versions: []})).toBe(
			"Uploading publishes this file as the campaign homebrew (as version 1). No campaign homebrew is active now, so nothing is removed.",
		);
	});
});
