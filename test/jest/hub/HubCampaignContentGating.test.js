import crypto from "node:crypto";
import {existsSync} from "node:fs";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";

import {
	canonicalizeCampaignSourceId,
	evaluateCampaignContentEntity,
	filterCampaignContentEntities,
	getCharacterCampaignContentCompliance,
	getCampaignCharacterPreflightReport,
	getCampaignContentViolationMessage,
	getCampaignContentPanelHref,
	getCharacterCampaignContentMutationCompliance,
} from "../../../js/hub/hub-content-policy.js";
import {getCampaignUploadCharacterData} from "../../../js/hub/hub-local-character-adapter.js";
import {createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";
import {
	assertCharacterCampaignContentMutation,
	assertNewCharacterCampaignContent,
	getSiteBrewCatalogDocument,
	getSiteBrewIndexEntries,
	pBuildCampaignContentSiteCatalog,
	pGetCampaignContentCatalog,
} from "../../../server/src/campaign-content-policy.js";
import {MemoryHubStore} from "../../../server/src/memory-hub-store.js";

const SITE_BREW_MANIFEST_PATH = fileURLToPath(new URL("../../../server/data/campaign-content-site-brews.json", import.meta.url));
const SITE_BREW_INDEX_PATH = fileURLToPath(new URL("../../../homebrew/index.json", import.meta.url));
const SITE_BREW_CACHE_DIR = fileURLToPath(new URL("../../../.cache/site-brew", import.meta.url));

const AVAILABLE_SOURCES = ["PHB", "XPHB", "DMG", "CMP"];
const AVAILABLE_SPECIES = ["Human|PHB", "Elf (High)|PHB", "Elf (High)|XPHB", "Elf|XPHB", "Firbolg|CMP"];

function getContentPolicy ({
	sources = ["PHB"],
	species = [],
	editions = ["2014"],
} = {}) {
	return {version: 1, sources, species, editions};
}

function setContentPolicy (policy, {
	sources = ["PHB"],
	species = [],
	editions = ["2014"],
} = {}) {
	policy.rules.find(rule => rule.id === "content.sources.allowed").parameters.sources = sources;
	policy.rules.find(rule => rule.id === "content.species.allowed").parameters.species = species;
	policy.rules.find(rule => rule.id === "content.editions.allowed").parameters.editions = editions;
	return policy;
}

describe("Campaign content policy evaluator", () => {
	it("canonicalizes stable source aliases and resolves edition conflicts deterministically", () => {
		expect(canonicalizeCampaignSourceId(" phb-2014 ")).toBe("PHB");
		expect(canonicalizeCampaignSourceId("phb2024")).toBe("XPHB");
		expect(evaluateCampaignContentEntity({
			contentPolicy: getContentPolicy(),
			entity: {name: "Human", source: "PHB", edition: "classic"},
			kind: "species",
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
		})).toEqual(expect.objectContaining({isAllowed: true}));
		expect(evaluateCampaignContentEntity({
			contentPolicy: getContentPolicy({sources: [], editions: ["2014"]}),
			entity: {name: "Human", source: "XPHB", edition: "classic"},
			kind: "species",
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		})).toEqual(expect.objectContaining({
			isAllowed: false,
			violations: expect.arrayContaining([
				expect.objectContaining({code: "CONTENT_EDITION_UNKNOWN"}),
			]),
		}));
		expect(evaluateCampaignContentEntity({
			contentPolicy: getContentPolicy({sources: [], editions: ["2024"]}),
			entity: {name: "Spoofed feat", source: "phb", edition: "one"},
			kind: "feat",
			availableSources: AVAILABLE_SOURCES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		})).toEqual(expect.objectContaining({
			isAllowed: false,
			violations: expect.arrayContaining([
				expect.objectContaining({code: "CONTENT_EDITION_UNKNOWN"}),
			]),
		}));
	});

	it("treats each species variant as a distinct name|source identity", () => {
		const policy = getContentPolicy({
			sources: ["PHB"],
			species: ["Elf (High)|PHB"],
			editions: ["2014"],
		});
		expect(filterCampaignContentEntities({
			contentPolicy: policy,
			kind: "species",
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
			entities: [
				{name: "Elf (High)", source: "PHB"},
				{name: "Human", source: "PHB"},
				{name: "Elf", source: "XPHB", edition: "one"},
			],
		})).toEqual([{name: "Elf (High)", source: "PHB"}]);
	});

	it("grandfathers existing identities, permits removals, and blocks only newly disallowed choices", () => {
		const legacy = {
			name: "Private hero name",
			race: {name: "Elf", source: "XPHB", edition: "one"},
			inventory: [{id: "legacy-item", item: {name: "Legacy blade", source: "XPHB", edition: "one"}, quantity: 1}],
		};
		const policy = getContentPolicy();
		const unrelated = getCharacterCampaignContentMutationCompliance({
			contentPolicy: policy,
			before: legacy,
			after: {...structuredClone(legacy), xp: 100},
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
		});
		expect(unrelated.total).toBe(0);

		const removed = structuredClone(legacy);
		delete removed.race;
		removed.inventory = [];
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy: policy,
			before: legacy,
			after: removed,
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
		}).total).toBe(0);

		const added = structuredClone(legacy);
		added.feats = [{name: "New feat", source: "XPHB", edition: "one"}];
		const report = getCharacterCampaignContentMutationCompliance({
			contentPolicy: policy,
			before: legacy,
			after: added,
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
			rulesVersionId: "rules-2",
		});
		expect(report).toEqual(expect.objectContaining({
			rulesVersionId: "rules-2",
			total: 2,
			findings: expect.arrayContaining([
				expect.objectContaining({code: "CONTENT_SOURCE_NOT_ALLOWED", disposition: "blocking"}),
				expect.objectContaining({code: "CONTENT_EDITION_NOT_ALLOWED", disposition: "blocking"}),
			]),
		}));
		expect(JSON.stringify(report)).not.toContain(legacy.name);
	});

	it("treats species-base and edition changes as new choices rather than grandfathered content", () => {
		const speciesBefore = {
			race: {name: "High", source: "PHB", _baseName: "Elf", _baseSource: "PHB"},
		};
		const speciesAfter = structuredClone(speciesBefore);
		speciesAfter.race._baseSource = "XPHB";
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy: getContentPolicy(),
			before: speciesBefore,
			after: speciesAfter,
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		}).findings).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "CONTENT_SOURCE_NOT_ALLOWED", disposition: "blocking"}),
			expect.objectContaining({code: "CONTENT_EDITION_NOT_ALLOWED", disposition: "blocking"}),
		]));

		const editionBefore = {feats: [{name: "Campaign Feat", source: "CMP", edition: "classic"}]};
		const editionAfter = {feats: [{name: "Campaign Feat", source: "CMP", edition: "one"}]};
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy: getContentPolicy({sources: ["CMP"]}),
			before: editionBefore,
			after: editionAfter,
			availableSources: AVAILABLE_SOURCES,
			sourceEditions: {CMP: "2014"},
		}).findings).toEqual([
			expect.objectContaining({code: "CONTENT_EDITION_UNKNOWN", disposition: "blocking"}),
		]);
	});

	it("rejects client-asserted intrinsic grants and bounds legacy reports", () => {
		const policy = getContentPolicy();
		const intrinsic = {
			spellcasting: {
				innateSpells: [{name: "Granted spell", source: "XPHB", edition: "one"}],
			},
		};
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy: policy,
			before: {},
			after: intrinsic,
			availableSources: AVAILABLE_SOURCES,
		}).total).toBe(2);

		const character = {
			spellcasting: {
				spellsKnown: Array.from({length: 8}, (_, ix) => ({name: `Spell ${ix}`, source: "XPHB", edition: "one"})),
			},
		};
		const report = getCharacterCampaignContentCompliance({
			contentPolicy: policy,
			character,
			availableSources: AVAILABLE_SOURCES,
			limit: 3,
		});
		expect(report.total).toBe(16);
		expect(report.findings).toHaveLength(3);
		expect(report.isTruncated).toBe(true);
		expect(report.findings.map(it => it.entity.uid)).toEqual([...report.findings.map(it => it.entity.uid)].sort());
	});

	it("enforces every newly added source-bearing feature", () => {
		const report = getCharacterCampaignContentMutationCompliance({
			contentPolicy: getContentPolicy({sources: ["XPHB"], editions: ["2024"]}),
			before: {features: []},
			after: {
				features: [{name: "Action Surge", source: "PHB", edition: "classic", featureType: "Class"}],
			},
			availableSources: AVAILABLE_SOURCES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		});
		expect(report.findings).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "CONTENT_SOURCE_NOT_ALLOWED", disposition: "blocking"}),
			expect.objectContaining({code: "CONTENT_EDITION_NOT_ALLOWED", disposition: "blocking"}),
		]));
	});

	it("permits deterministic feature repair for an unchanged legacy root but not level-up grants", () => {
		const contentPolicy = getContentPolicy({sources: ["PHB"], editions: ["2014"]});
		const before = {classes: [{name: "Fighter", source: "XPHB", level: 1}], features: []};
		const repaired = {
			classes: [{name: "Fighter", source: "XPHB", level: 1}],
			features: [{name: "Fighting Style", source: "XPHB", edition: "one", featureType: "Class"}],
		};
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy,
			before,
			after: repaired,
			availableSources: AVAILABLE_SOURCES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		}).total).toBe(0);

		const levelled = structuredClone(repaired);
		levelled.classes[0].level = 2;
		expect(getCharacterCampaignContentMutationCompliance({
			contentPolicy,
			before,
			after: levelled,
			availableSources: AVAILABLE_SOURCES,
			sourceEditions: {PHB: "2014", XPHB: "2024"},
		}).findings).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "CONTENT_SOURCE_NOT_ALLOWED", disposition: "blocking"}),
			expect.objectContaining({code: "CONTENT_EDITION_NOT_ALLOWED", disposition: "blocking"}),
		]));
	});

	it("fails closed when an entity omits its source identity", () => {
		const report = getCharacterCampaignContentMutationCompliance({
			contentPolicy: getContentPolicy(),
			before: {},
			after: {race: {name: "Unidentified species"}},
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
		});
		expect(report.findings).toEqual(expect.arrayContaining([
			expect.objectContaining({code: "CONTENT_ID_INVALID", disposition: "blocking"}),
			expect.objectContaining({code: "CONTENT_EDITION_UNKNOWN", disposition: "blocking"}),
		]));
	});

	it("admits only player-authored custom items and backgrounds outside the source catalog", () => {
		const restrictive = getContentPolicy({sources: ["PHB"], species: ["Human|PHB"], editions: ["2014"]});
		for (const contentPolicy of [getContentPolicy({sources: [], editions: ["2014", "2024"]}), restrictive]) {
			const report = getCharacterCampaignContentMutationCompliance({
				contentPolicy,
				before: {},
				after: {
					background: {name: "My Backstory", source: "Custom", _isCustom: true},
					inventory: [{id: "locket", item: {name: "Grandma's Locket", source: "Custom", _isCustom: true, type: "gear"}, quantity: 1}],
				},
				availableSources: AVAILABLE_SOURCES,
				availableSpecies: AVAILABLE_SPECIES,
			});
			expect(report.total).toBe(0);
		}

		const governed = getCharacterCampaignContentMutationCompliance({
			contentPolicy: getContentPolicy({sources: [], editions: ["2014", "2024"]}),
			before: {},
			after: {
				race: {name: "Custom folk", source: "Custom", _isCustom: true},
				classes: [{name: "Custom class", source: "Custom", _isCustom: true, subclass: {name: "Custom path", source: "Custom", _isCustom: true}}],
				feats: [{name: "Custom feat", source: "Custom", _isCustom: true}],
				spellcasting: {spellsKnown: [{name: "Custom spell", source: "Custom", _isCustom: true}]},
				features: [{name: "Custom feature", source: "Custom", _isCustom: true}],
				background: {name: "Unmarked custom", source: "Custom"},
				inventory: [
					{id: "spoof", item: {name: "Spoofed", source: "PERSONAL", _isCustom: true}, quantity: 1},
					{id: "unmarked", item: {name: "Unmarked", source: "Custom"}, quantity: 1},
				],
			},
			availableSources: AVAILABLE_SOURCES,
			availableSpecies: AVAILABLE_SPECIES,
			limit: 100,
		});
		expect(new Set(governed.findings.map(finding => finding.entity.kind))).toEqual(new Set([
			"species",
			"class",
			"subclass",
			"feat",
			"spell",
			"content",
			"background",
			"item",
		]));
		expect(governed.findings.filter(finding => finding.code === "CONTENT_SOURCE_UNKNOWN").map(finding => finding.entity.uid))
			.toEqual(expect.arrayContaining(["Spoofed|PERSONAL", "Unmarked|Custom", "Unmarked custom|Custom"]));
	});

	it("includes active campaign brew sources and merged species variants in the publication catalog", async () => {
		const generated = await pGetCampaignContentCatalog();
		expect(generated).toEqual(await pBuildCampaignContentSiteCatalog());
		expect(generated.sources).toEqual(expect.arrayContaining(["COMCRAF", "Arcadia11", "CaBoMP", "TGTT", "TGTT-2024"]));
		expect(generated.species).toContain("Nyuidj|TGTT");
		expect(generated.sources).toEqual(expect.arrayContaining([
			"BH2022",
			"ValdaPlayerPack",
			"GrimHollowPG24",
			"GrimHollowCG24",
			"HumblewoodCampaignSetting",
		]));
		expect(generated.species).toEqual(expect.arrayContaining([
			"Human|PHB",
			"Mandrake|ValdaPlayerPack",
			"Cervan|HumblewoodCampaignSetting",
		]));
		expect(generated.sourceEditions).toEqual(expect.objectContaining({
			ValdaPlayerPack: "2024",
			GrimHollowPG24: "2024",
		}));
		expect(generated.sourceEditions).toEqual(expect.objectContaining({
			COMCRAF: "2014",
			Arcadia11: "2014",
			CaBoMP: "2024",
			TGTT: "2024",
			"TGTT-2014": "2014",
			"TGTT-2024": "2024",
		}));

		const catalog = await pGetCampaignContentCatalog({
			brewBundle: {
				content: [{
					head: {filename: "campaign.json"},
					body: {
						_meta: {sources: [{json: "CMP", abbreviation: "CMP", full: "Campaign"}]},
						race: [{
							name: "Firbolg",
							source: "CMP",
							subraces: [{name: "Dreamer"}],
						}],
					},
				}],
			},
		});
		expect(catalog.sources).toEqual(expect.arrayContaining(["PHB", "XPHB", "CMP"]));
		expect(catalog.species).toEqual(expect.arrayContaining(["Elf (High)|PHB", "Firbolg (Dreamer)|CMP"]));
		expect(catalog.species).toEqual(expect.arrayContaining([
			"Elf (Eladrin)|PHB",
			"Human (Base)|PHB",
			"Dragonborn (Black)|XPHB",
		]));
		expect(catalog.sourceEditions).toEqual(expect.objectContaining({
			Ar8: "2014",
			FRHoF: "2024",
			XPHB: "2024",
		}));
		await expect(pGetCampaignContentCatalog({
			brewBundle: {
				content: [{
					head: {filename: "spoofed-phb.json"},
					body: {
						_meta: {
							edition: "one",
							sources: [{json: "PHB", abbreviation: "PHB", full: "Spoofed PHB"}],
						},
						feat: [{name: "Spoofed feat", source: "PHB"}],
					},
				}],
			},
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
		await expect(pGetCampaignContentCatalog({
			brewBundle: {
				content: [
					{body: {_meta: {edition: "classic", sources: [{json: "CMP", edition: "classic"}]}}},
					{body: {_meta: {edition: "one", sources: [{json: "cmp", edition: "one"}]}}},
				],
			},
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
	});

	it("names the blocking content and the fix in a bounded content-policy message", () => {
		const finding = (code, kind, uid, source, edition = null) => ({
			ruleId: "content.sources.allowed",
			code,
			entity: {uid, source, edition, kind},
			provenance: "character",
			disposition: "blocking",
		});
		expect(getCampaignContentViolationMessage(null)).toBeNull();
		expect(getCampaignContentViolationMessage({findings: []})).toBeNull();

		const notAllowed = getCampaignContentViolationMessage({
			total: 4,
			isTruncated: false,
			findings: [
				finding("CONTENT_SPECIES_NOT_ALLOWED", "species", "Elf (High)|PHB", "PHB", "2014"),
				finding("CONTENT_SOURCE_NOT_ALLOWED", "spell", "Toll the Dead|XGE", "XGE", "2014"),
				finding("CONTENT_EDITION_NOT_ALLOWED", "feat", "Alert|XPHB", "XPHB", "2024"),
				finding("CONTENT_ID_INVALID", "item", null, null),
			],
		});
		expect(notAllowed).toBe(
			"The campaign can't accept some of this character's content: species Elf (High) (PHB), spell Toll the Dead (XGE), feat Alert (XPHB), and an item without a recognizable name or source. "
			+ "The campaign rules don't allow source XGE, the 2024 edition, or species Elf (High) (PHB): ask the DM to allow it, or replace that content. "
			+ "Remove or re-add content without a recognizable name or source.",
		);

		const many = getCampaignContentViolationMessage({
			total: 14,
			isTruncated: true,
			findings: Array.from({length: 7}, (_, ix) => [
				finding("CONTENT_SOURCE_UNKNOWN", "class", `Class ${ix}|SRC${ix}`, `SRC${ix}`),
				finding("CONTENT_EDITION_UNKNOWN", "class", `Class ${ix}|SRC${ix}`, `SRC${ix}`),
			]).flat().slice(0, 10),
		});
		expect(many).toBe(
			"The campaign can't accept some of this character's content: class Class 0 (SRC0), class Class 1 (SRC1), class Class 2 (SRC2), class Class 3 (SRC3), class Class 4 (SRC4), and more. "
			+ "This campaign has no content from SRC0, SRC1, SRC2, SRC3, SRC4, and more: ask your DM to add the homebrew that provides them in Campaign content, or remove or replace that content.",
		);
		expect(getCampaignContentViolationMessage({
			total: 7,
			isTruncated: false,
			findings: Array.from({length: 7}, (_, ix) => finding("CONTENT_SPECIES_UNKNOWN", "species", `Folk ${ix}|SBR`, "SBR")),
		})).toContain("species Folk 4 (SBR), and 2 more. This campaign has no content from SBR: ask your DM");

		const managerReport = {
			total: 2,
			isTruncated: false,
			findings: [
				finding("CONTENT_SOURCE_UNKNOWN", "class", "Homebrew Knight|MyBrew", "MyBrew"),
				finding("CONTENT_SOURCE_NOT_ALLOWED", "spell", "Toll the Dead|XGE", "XGE", "2014"),
			],
		};
		expect(getCampaignContentViolationMessage(managerReport, {isManager: true})).toBe(
			"The campaign can't accept some of this character's content: class Homebrew Knight (MyBrew) and spell Toll the Dead (XGE). "
			+ "This campaign has no content from MyBrew: add the homebrew that provides it in Campaign content, or remove or replace that content. "
			+ "The campaign rules don't allow source XGE: allow it in the campaign rules, or replace that content.",
		);
		expect(getCampaignContentViolationMessage(managerReport)).toContain("ask your DM to add the homebrew that provides it in Campaign content");
	});

	it("deep-links content rejections to the campaign's Campaign content panel", () => {
		expect(getCampaignContentPanelHref("11111111-1111-4111-8111-111111111111"))
			.toBe("campaign.html?id=11111111-1111-4111-8111-111111111111#campaign-homebrew");
		expect(getCampaignContentPanelHref("a b&c")).toBe("campaign.html?id=a%20b%26c#campaign-homebrew");
		expect(getCampaignContentPanelHref(null)).toBeNull();
		expect(getCampaignContentPanelHref("")).toBeNull();
	});

	it("builds the site catalog from every served site-index brew and fails loudly when the manifest is stale", async () => {
		const manifest = JSON.parse(await readFile(SITE_BREW_MANIFEST_PATH, "utf8"));
		const index = JSON.parse(await readFile(SITE_BREW_INDEX_PATH, "utf8"));
		const entries = getSiteBrewIndexEntries(index);
		expect(entries.filter(entry => entry.kind === "url").map(entry => entry.url))
			.toEqual(manifest.brews.map(brew => brew.url));
		expect(entries.map(entry => entry.kind === "url" ? entry.url : entry.name)).toEqual(index.toImport);

		const stale = structuredClone(manifest);
		const [dropped] = stale.brews.splice(0, 1);
		await expect(pBuildCampaignContentSiteCatalog({siteBrewManifest: stale}))
			.rejects.toThrow(`missing: ${dropped.url}`);
		expect(() => getSiteBrewIndexEntries({toImport: ["http://example.com/brew.json"]})).toThrow(/toImport\[0\]/);
		expect(() => getSiteBrewIndexEntries({toImport: ["../outside.json"]})).toThrow(/toImport\[0\]/);

		// A developer cache (gitignored, never required in CI) must reduce to exactly the committed manifest entry.
		for (const brew of manifest.brews) {
			const cachePath = `${SITE_BREW_CACHE_DIR}/${crypto.createHash("sha256").update(brew.url).digest("hex").slice(0, 16)}.json`;
			if (!existsSync(cachePath)) continue;
			const text = await readFile(cachePath, "utf8");
			if (crypto.createHash("sha256").update(text).digest("hex") !== brew.sha256) continue;
			expect(getSiteBrewCatalogDocument(JSON.parse(text))).toEqual(brew.document);
		}
	});

	it("reduces a served brew to a catalog-equivalent manifest document", async () => {
		const document = {
			_meta: {
				edition: "one",
				sources: [{json: "SBR", abbreviation: "SBR", full: "Site brew", authors: ["A"]}],
			},
			spell: [{name: "Shared spell", source: "sbr", entries: [{type: "entries", entries: [{name: "Nested", source: "PHB"}]}]}],
			race: [
				{
					name: "Folk",
					source: "SBR",
					entries: ["Long prose"],
					subraces: [{entries: ["Nameless"]}, {name: "Hill", source: "SBR", entries: ["Prose"]}],
				},
				{
					name: "Shifter",
					source: "SBR",
					_versions: [{
						_abstract: {name: "Shifter; {{kind}}", source: "SBR", _mod: {entries: {mode: "appendArr"}}},
						_implementations: [{_variables: {kind: "Beast"}}, {_variables: {kind: "Wild"}}],
					}],
				},
			],
			subrace: [{name: "Deep", raceName: "Folk", raceSource: "SBR", entries: ["Prose"]}],
		};
		const pCatalog = body => pGetCampaignContentCatalog({brewBundle: {content: [{head: {filename: "site-brew.json"}, body}]}});
		const reduced = getSiteBrewCatalogDocument(document);
		expect(await pCatalog(reduced)).toEqual(await pCatalog(document));
		expect((await pCatalog(reduced)).species).toEqual(expect.arrayContaining([
			"Folk|SBR",
			"Folk (Base)|SBR",
			"Folk (Hill)|SBR",
			"Folk (Deep)|SBR",
			"Shifter; Beast|SBR",
			"Shifter; Wild|SBR",
		]));
		expect(JSON.stringify(reduced)).not.toContain("prose");
	});

	it("reuses a content-addressed campaign catalog without traversing the bundle again", async () => {
		const brewBundle = {
			id: crypto.randomUUID(),
			contentHash: "a".repeat(64),
			content: [{
				body: {
					_meta: {sources: [{json: "CACHE", abbreviation: "CACHE", full: "Cache"}]},
					feat: [{name: "Cached feat", source: "CACHE"}],
				},
			}],
		};
		const first = await pGetCampaignContentCatalog({brewBundle});
		Object.defineProperty(brewBundle, "content", {
			get: () => { throw new Error("cached campaign brew was traversed twice"); },
		});

		expect(await pGetCampaignContentCatalog({brewBundle})).toEqual(first);
	});
});

describe("Player-authored custom content exemption boundaries", () => {
	const OPEN_POLICY = getContentPolicy({sources: [], editions: ["2014", "2024"]});
	const RESTRICTIVE_POLICY = getContentPolicy({sources: ["PHB"], species: ["Human|PHB"], editions: ["2014"]});
	const CONTENT_CATALOG = {
		sources: AVAILABLE_SOURCES,
		species: AVAILABLE_SPECIES,
		sourceEditions: {PHB: "2014", XPHB: "2024", DMG: "2014"},
	};
	const NON_EXEMPT_KINDS = ["species", "class", "subclass", "feat", "optionalFeature", "spell", "content"];
	const getCustom = (name, overrides = {}) => ({name, source: "Custom", _isCustom: true, ...overrides});
	const evaluate = (entity, kind, contentPolicy = OPEN_POLICY) => evaluateCampaignContentEntity({
		contentPolicy,
		entity,
		kind,
		availableSources: CONTENT_CATALOG.sources,
		availableSpecies: CONTENT_CATALOG.species,
		sourceEditions: CONTENT_CATALOG.sourceEditions,
	});
	const getCharacterWithCustomKind = (kind, entity) => {
		const character = {
			background: getCustom("My Backstory"),
			inventory: [{id: "locket", item: getCustom("Grandma's Locket", {type: "gear"}), quantity: 1}],
		};
		if (kind === "species") character.race = entity;
		if (kind === "class") character.classes = [{...entity, level: 1}];
		if (kind === "subclass") character.classes = [{name: "Fighter", source: "PHB", level: 3, subclass: entity}];
		if (kind === "feat") character.feats = [entity];
		if (kind === "optionalFeature") character.features = [{...entity, featureType: "Optional Feature"}];
		if (kind === "spell") character.spellcasting = {spellsKnown: [entity]};
		if (kind === "content") character.features = [entity];
		if (kind === "item") character.inventory.push({id: "boundary", item: entity, quantity: 1});
		if (kind === "background") character.background = entity;
		return character;
	};
	const getRejection = fn => {
		try {
			fn();
		} catch (error) {
			return error;
		}
		return null;
	};
	const getServerRejection = ({character, contentPolicy = OPEN_POLICY}) => getRejection(() => assertCharacterCampaignContentMutation({
		contentPolicy,
		before: {},
		after: character,
		contentCatalog: CONTENT_CATALOG,
		rulesVersionId: "rules-1",
	}));

	it.each(["item", "background"])("exempts a custom-flagged %s with source Custom from catalog and policy checks", kind => {
		for (const contentPolicy of [OPEN_POLICY, RESTRICTIVE_POLICY]) {
			expect(evaluate(getCustom("Mine"), kind, contentPolicy)).toEqual({
				isAllowed: true,
				entity: {uid: "Mine|Custom", source: "Custom", edition: null, kind},
				violations: [],
			});
		}
	});

	it.each(NON_EXEMPT_KINDS)("governs a custom-flagged %s with source Custom through the full catalog checks", kind => {
		const result = evaluate(getCustom("Mine"), kind);
		expect(result.isAllowed).toBe(false);
		expect(result.violations).toContainEqual(expect.objectContaining({code: "CONTENT_SOURCE_UNKNOWN"}));
	});

	it.each(NON_EXEMPT_KINDS)("rejects a custom-flagged %s at the server mutation and create call sites alongside exempt custom items/backgrounds", kind => {
		const character = getCharacterWithCustomKind(kind, getCustom(`Custom ${kind}`));
		const rejection = getServerRejection({character});
		expect(rejection?.code).toBe("CONTENT_POLICY_VIOLATION");
		const {report} = rejection.details;
		expect(report.isTruncated).toBe(false);
		expect(report.findings.map(finding => finding.code)).toContain("CONTENT_SOURCE_UNKNOWN");
		expect(new Set(report.findings.map(finding => finding.entity.kind))).toEqual(new Set([kind]));
		expect(new Set(report.findings.map(finding => finding.entity.uid))).toEqual(new Set([`Custom ${kind}|Custom`]));

		expect(getRejection(() => assertNewCharacterCampaignContent({
			contentPolicy: OPEN_POLICY,
			character,
			contentCatalog: CONTENT_CATALOG,
			rulesVersionId: "rules-1",
		}))).toMatchObject({code: "CONTENT_POLICY_VIOLATION", details: {report}});
		expect(getCampaignCharacterPreflightReport({
			character,
			context: {rulesVersion: {id: "rules-1", contentPolicy: OPEN_POLICY}, contentCatalog: CONTENT_CATALOG},
		})).toEqual(report);
	});

	it("admits a character whose only off-catalog content is exempt custom items and backgrounds on every call site", () => {
		const character = getCharacterWithCustomKind(null, null);
		for (const contentPolicy of [OPEN_POLICY, RESTRICTIVE_POLICY]) {
			expect(getServerRejection({character, contentPolicy})).toBeNull();
			expect(getCampaignCharacterPreflightReport({
				character,
				context: {rulesVersion: {id: "rules-1", contentPolicy}, contentCatalog: CONTENT_CATALOG},
			})).toMatchObject({total: 0, findings: []});
		}
	});

	it.each([
		["a book source the policy disallows", "PHB", getContentPolicy({sources: ["XPHB"], editions: ["2024"]}), "CONTENT_SOURCE_NOT_ALLOWED"],
		["the other edition's book source", "XPHB", RESTRICTIVE_POLICY, "CONTENT_SOURCE_NOT_ALLOWED"],
		["personal brew", "MyPersonalBrew", OPEN_POLICY, "CONTENT_SOURCE_UNKNOWN"],
		["lowercase custom", "custom", OPEN_POLICY, "CONTENT_SOURCE_UNKNOWN"],
		["uppercase CUSTOM", "CUSTOM", OPEN_POLICY, "CONTENT_SOURCE_UNKNOWN"],
	])("governs a custom-flagged item or background claiming %s", (_label, source, contentPolicy, code) => {
		for (const kind of ["item", "background"]) {
			const entity = getCustom(`Spoofed ${kind}`, {source});
			const result = evaluate(entity, kind, contentPolicy);
			expect(result.isAllowed).toBe(false);
			expect(result.violations).toContainEqual(expect.objectContaining({code}));

			const rejection = getServerRejection({character: getCharacterWithCustomKind(kind, entity), contentPolicy});
			expect(rejection?.code).toBe("CONTENT_POLICY_VIOLATION");
			expect(rejection.details.report.findings).toContainEqual(expect.objectContaining({
				code,
				entity: expect.objectContaining({kind, uid: `Spoofed ${kind}|${source}`}),
			}));
		}
	});

	it.each([
		["omits _isCustom", {}],
		["sets _isCustom false", {_isCustom: false}],
		["sets a truthy non-boolean _isCustom string", {_isCustom: "true"}],
		["sets a truthy non-boolean _isCustom number", {_isCustom: 1}],
	])("governs a Custom-source item or background that %s", (_label, flag) => {
		for (const kind of ["item", "background"]) {
			const entity = {name: `Unmarked ${kind}`, source: "Custom", ...flag};
			const result = evaluate(entity, kind);
			expect(result.isAllowed).toBe(false);
			expect(result.violations).toContainEqual(expect.objectContaining({code: "CONTENT_SOURCE_UNKNOWN"}));

			const rejection = getServerRejection({character: getCharacterWithCustomKind(kind, entity)});
			expect(rejection?.code).toBe("CONTENT_POLICY_VIOLATION");
			expect(new Set(rejection.details.report.findings.map(finding => finding.entity.uid))).toEqual(new Set([`Unmarked ${kind}|Custom`]));
		}
	});

	it("applies the exemption only to item and background kinds inferred for picker filtering", () => {
		const entities = [
			getCustom("Picked item", {__prop: "item"}),
			getCustom("Picked background", {__prop: "background"}),
			getCustom("Picked spell", {__prop: "spell"}),
			getCustom("Picked feat", {__prop: "feat"}),
			getCustom("Picked race", {__prop: "race"}),
			getCustom("Picked class", {__prop: "class"}),
		];
		expect(filterCampaignContentEntities({
			contentPolicy: RESTRICTIVE_POLICY,
			entities,
			availableSources: CONTENT_CATALOG.sources,
			availableSpecies: CONTENT_CATALOG.species,
			sourceEditions: CONTENT_CATALOG.sourceEditions,
		}).map(entity => entity.name)).toEqual(["Picked item", "Picked background"]);
	});
});

describe("Memory campaign content enforcement", () => {
	let store;
	let account;
	let campaign;

	beforeEach(async () => {
		store = new MemoryHubStore();
		account = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: crypto.randomUUID(),
			displayName: "DM",
		});
		campaign = (await store.pCreateCampaign({
			accountId: account.id,
			name: "Content policy",
			idempotencyKey: crypto.randomUUID(),
		})).campaign;
	});

	it("admits repository-bundled and generated character content before a restrictive policy exists", async () => {
		const character = (await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {
				name: "Bundled content",
				race: {name: "Nyuidj", source: "TGTT"},
				inventory: [{
					id: "crafting-material",
					item: {name: "Aarakocra Feathers", source: "COMCRAF"},
					quantity: 1,
				}],
			},
			schemaVersion: 1,
			clientImportId: "bundled-content",
			idempotencyKey: crypto.randomUUID(),
		})).character;

		expect(character.data.race.source).toBe("TGTT");
		expect(character.data.inventory[0].item.source).toBe("COMCRAF");
	});

	it("admits site-index brew and player-authored custom content but still rejects personal brew", async () => {
		const pCreate = (label, data) => store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: label, ...data},
			schemaVersion: 1,
			clientImportId: label,
			idempotencyKey: crypto.randomUUID(),
		});
		const admitted = [
			["blood-hunter", {
				race: {name: "Human", source: "PHB"},
				classes: [{name: "Blood Hunter", source: "BH2022", level: 3, subclass: {name: "Order of the Lycan", shortName: "Lycan", source: "BH2022"}}],
			}],
			["valda", {
				race: {name: "Mandrake", source: "ValdaPlayerPack"},
				feats: [{name: "Brutal Grip", source: "ValdaPlayerPack"}],
				spellcasting: {spellsKnown: [{name: "Accelerate/Decelerate", source: "ValdaPlayerPack"}]},
			}],
			["custom", {
				background: {name: "My Backstory", source: "Custom", _isCustom: true},
				inventory: [{id: "locket", item: {name: "Grandma's Locket", source: "Custom", _isCustom: true}, quantity: 1}],
			}],
		];
		for (const [label, data] of admitted) {
			expect((await pCreate(label, data)).character.campaignId).toBe(campaign.id);
		}

		const eventsBefore = store._events.length;
		const receiptsBefore = store._commandReceipts.size;
		const auditBefore = store._audit.length;
		const charactersBefore = store._characters.size;
		const rejection = await pCreate("personal-brew", {
			classes: [{name: "Homebrew Knight", source: "MyPersonalBrew", level: 1}],
		}).catch(error => error);
		expect(rejection).toEqual(expect.objectContaining({
			code: "CONTENT_POLICY_VIOLATION",
			details: {report: expect.objectContaining({
				findings: expect.arrayContaining([expect.objectContaining({
					code: "CONTENT_SOURCE_UNKNOWN",
					entity: expect.objectContaining({uid: "Homebrew Knight|MyPersonalBrew", kind: "class"}),
				})]),
			})},
		}));
		expect(getCampaignContentViolationMessage(rejection.details.report)).toBe(
			"The campaign can't accept some of this character's content: class Homebrew Knight (MyPersonalBrew). "
			+ "This campaign has no content from MyPersonalBrew: ask your DM to add the homebrew that provides it in Campaign content, or remove or replace that content.",
		);
		expect(store._events).toHaveLength(eventsBefore);
		expect(store._commandReceipts.size).toBe(receiptsBefore);
		expect(store._audit).toHaveLength(auditBefore);
		expect(store._characters.size).toBe(charactersBefore);
	});

	it("pre-flights an Add cloud copy against the browser's campaign context exactly as the server rejects it", async () => {
		const policy = setContentPolicy(createDefaultCampaignRulesPolicy(), {
			sources: ["PHB"],
			species: ["Human (Base)|PHB"],
			editions: ["2014"],
		});
		const {rulesVersion} = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy,
			expectedActiveRulesVersionId: null,
			idempotencyKey: crypto.randomUUID(),
		});
		const serverContext = await store.pGetCampaignContext({accountId: account.id, campaignId: campaign.id});
		// The browser receives the context as JSON, with the catalog the context route adds.
		const context = JSON.parse(JSON.stringify({
			...serverContext,
			contentCatalog: await pGetCampaignContentCatalog({brewBundle: serverContext.brewBundle}),
		}));
		const pCreate = (label, data) => store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data,
			schemaVersion: 1,
			clientImportId: label,
			rulesVersionId: rulesVersion.id,
			idempotencyKey: crypto.randomUUID(),
		});

		const incompatible = getCampaignUploadCharacterData({
			id: "local-elf",
			_savedAt: 1,
			name: "Elowen",
			race: {name: "Elf", source: "XPHB", edition: "one"},
			classes: [{name: "Homebrew Knight", source: "MyPersonalBrew", level: 1}],
			background: {name: "My Backstory", source: "Custom", _isCustom: true},
		});
		const preflight = getCampaignCharacterPreflightReport({character: incompatible, context});
		const rejection = await pCreate("local-elf", incompatible).catch(error => error);
		expect(rejection.code).toBe("CONTENT_POLICY_VIOLATION");
		expect(preflight).toEqual(rejection.details.report);
		expect(preflight.findings.map(finding => finding.entity.uid)).not.toContain("My Backstory|Custom");
		const message = getCampaignContentViolationMessage(preflight);
		expect(message).toBe(getCampaignContentViolationMessage(rejection.details.report));
		expect(message).toContain("Homebrew Knight (MyPersonalBrew)");
		expect(message).toContain("Elf");

		const compatible = getCampaignUploadCharacterData({
			id: "local-human",
			name: "Hal",
			race: {name: "Human (Base)", source: "PHB", edition: "classic"},
			background: {name: "My Backstory", source: "Custom", _isCustom: true},
		});
		expect(getCampaignCharacterPreflightReport({character: compatible, context})).toMatchObject({total: 0, findings: []});
		await expect(pCreate("local-human", compatible)).resolves.toMatchObject({character: {campaignId: campaign.id}});
	});

	it("rejects invalid brew before create or historical activation side effects", async () => {
		const invalidContent = [{
			head: {filename: "spoofed-phb.json"},
			body: {
				_meta: {
					edition: "one",
					sources: [{json: "PHB", abbreviation: "PHB", full: "Spoofed PHB"}],
				},
				feat: [{name: "Spoofed feat", source: "PHB"}],
			},
		}];

		await expect(store.pCreateBrewBundleVersion({
			accountId: account.id,
			campaignId: campaign.id,
			contentHash: "invalid-create",
			content: invalidContent,
			manifest: [],
			idempotencyKey: "brew-validation:create",
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
		expect(store._brewVersions.size).toBe(0);

		const historicalId = crypto.randomUUID();
		store._brewVersions.set(historicalId, {
			id: historicalId,
			campaignId: campaign.id,
			version: 1,
			contentHash: "invalid-history",
			content: invalidContent,
			manifest: [],
			createdAt: new Date().toISOString(),
		});
		const eventsBefore = store._events.length;
		await expect(store.pActivateBrewBundleVersion({
			accountId: account.id,
			campaignId: campaign.id,
			brewBundleId: historicalId,
			expectedActiveBrewBundleVersionId: null,
			idempotencyKey: "brew-validation:activate",
		})).rejects.toEqual(expect.objectContaining({code: "BREW_INVALID"}));
		expect(store._campaigns.get(campaign.id).activeBrewBundleVersionId).toBeNull();
		expect(store._events).toHaveLength(eventsBefore);
		expect(store._commandReceipts.has(`${account.id}:brew-validation:activate`)).toBe(false);
	});

	it("enforces imports, direct writes, version fences, and grandfathered unrelated edits without leaking events", async () => {
		const legacy = (await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {
				name: "Legacy private name",
				race: {name: "Elf", source: "XPHB", edition: "one"},
				inventory: [],
			},
			schemaVersion: 1,
			clientImportId: "legacy",
			idempotencyKey: crypto.randomUUID(),
		})).character;
		const policy = setContentPolicy(createDefaultCampaignRulesPolicy(), {
			sources: ["PHB"],
			species: ["Human (Base)|PHB"],
			editions: ["2014"],
		});
		const published = await store.pCreateAndActivateRulesPolicy({
			accountId: account.id,
			campaignId: campaign.id,
			policy,
			expectedActiveRulesVersionId: null,
			idempotencyKey: crypto.randomUUID(),
		});
		const rulesVersionId = published.rulesVersion.id;

		const allowed = await store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Allowed", race: {name: "Human (Base)", source: "PHB", edition: "classic"}},
			schemaVersion: 1,
			clientImportId: "allowed",
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		});
		expect(allowed.character.data.race.source).toBe("PHB");

		await expect(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Denied", race: {name: "Elf", source: "XPHB", edition: "one"}},
			schemaVersion: 1,
			clientImportId: "denied",
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({
			code: "CONTENT_POLICY_VIOLATION",
			details: expect.objectContaining({
				report: expect.objectContaining({rulesVersionId}),
			}),
		}));

		await expect(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Personal brew", feats: [{name: "Personal feat", source: "PERSONAL"}]},
			schemaVersion: 1,
			clientImportId: "personal",
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({code: "CONTENT_POLICY_VIOLATION"}));

		await expect(store.pCreateCharacter({
			accountId: account.id,
			campaignId: campaign.id,
			data: {name: "Stale", race: {name: "Human", source: "PHB"}},
			schemaVersion: 1,
			clientImportId: "stale",
			rulesVersionId: null,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({code: "RULES_VERSION_STALE"}));

		const detached = await store.pCreateCharacter({
			accountId: account.id,
			data: {name: "Local-compatible", feats: [{name: "Personal feat", source: "PERSONAL"}]},
			schemaVersion: 1,
			clientImportId: "detached",
			idempotencyKey: crypto.randomUUID(),
		});
		expect(detached.character.campaignId).toBeNull();
		await expect(store.pMoveCharacter({
			accountId: account.id,
			characterId: detached.character.id,
			campaignId: campaign.id,
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({code: "CONTENT_POLICY_VIOLATION"}));
		expect((await store.pGetCharacter({accountId: account.id, characterId: detached.character.id})).character.campaignId).toBeNull();

		await expect(store.pCloneCharacter({
			accountId: account.id,
			characterId: legacy.id,
			campaignId: campaign.id,
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({code: "CONTENT_POLICY_VIOLATION"}));

		const lease = await store.pAcquireCharacterLease({
			accountId: account.id,
			sessionId: "session-1",
			characterId: legacy.id,
		});
		const renamed = await store.pPatchCharacter({
			accountId: account.id,
			sessionId: "session-1",
			characterId: legacy.id,
			baseRevision: legacy.revision,
			leaseEpoch: lease.epoch,
			patches: [{op: "replace", path: "/name", value: "Legacy renamed"}],
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		});
		expect(renamed.character.data.race.source).toBe("XPHB");

		const eventsBeforeDeniedWrite = store._events.length;
		await expect(store.pPatchCharacter({
			accountId: account.id,
			sessionId: "session-1",
			characterId: legacy.id,
			baseRevision: renamed.character.revision,
			leaseEpoch: lease.epoch,
			patches: [{op: "add", path: "/feats", value: [{name: "New feat", source: "XPHB", edition: "one"}]}],
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({
			code: "CONTENT_POLICY_VIOLATION",
			details: expect.not.objectContaining({characterName: expect.anything()}),
		}));
		expect(store._events).toHaveLength(eventsBeforeDeniedWrite);

		await expect(store.pGrantItem({
			accountId: account.id,
			campaignId: campaign.id,
			characterId: legacy.id,
			item: {name: "Denied item", source: "XPHB", edition: "one"},
			rulesVersionId,
			idempotencyKey: crypto.randomUUID(),
		})).rejects.toEqual(expect.objectContaining({code: "CONTENT_POLICY_VIOLATION"}));
	});

	it("rechecks membership after asynchronous content enforcement before committing", async () => {
		const player = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: crypto.randomUUID(),
			displayName: "Player",
		});
		const tokenHash = crypto.createHash("sha256").update("content-race-invite").digest("hex");
		await store.pCreateInvite({
			accountId: account.id,
			campaignId: campaign.id,
			role: "player",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		const {membership} = await store.pRedeemInvite({
			accountId: player.id,
			tokenHash,
			idempotencyKey: crypto.randomUUID(),
		});
		const pGetEnforcement = store._pGetCampaignContentEnforcement.bind(store);
		let releaseEnforcement;
		let markEnforcementStarted;
		const enforcementStarted = new Promise(resolve => markEnforcementStarted = resolve);
		const enforcementGate = new Promise(resolve => releaseEnforcement = resolve);
		store._pGetCampaignContentEnforcement = async campaignId => {
			markEnforcementStarted();
			await enforcementGate;
			return pGetEnforcement(campaignId);
		};

		const pending = store.pCreateCharacter({
			accountId: player.id,
			campaignId: campaign.id,
			data: {name: "Removed player character", race: {name: "Human", source: "PHB"}},
			schemaVersion: 1,
			clientImportId: "membership-race",
			idempotencyKey: crypto.randomUUID(),
		});
		await enforcementStarted;
		await store.pRemoveMember({
			accountId: account.id,
			campaignId: campaign.id,
			membershipId: membership.id,
			idempotencyKey: crypto.randomUUID(),
		});
		releaseEnforcement();

		await expect(pending).rejects.toEqual(expect.objectContaining({code: "CAMPAIGN_NOT_FOUND"}));
		expect([...store._characters.values()].filter(character => character.ownerAccountId === player.id)).toHaveLength(0);
	});

	it("rechecks co-DM authorization after catalog loading before publishing policy", async () => {
		const coDm = await store.pUpsertOAuthAccount({
			provider: "test",
			providerSubject: crypto.randomUUID(),
			displayName: "Co-DM",
		});
		const tokenHash = crypto.createHash("sha256").update("content-policy-race-invite").digest("hex");
		await store.pCreateInvite({
			accountId: account.id,
			campaignId: campaign.id,
			role: "co_dm",
			tokenHash,
			expiresAt: new Date(Date.now() + 60_000),
			maxUses: 1,
			idempotencyKey: crypto.randomUUID(),
		});
		const {membership} = await store.pRedeemInvite({
			accountId: coDm.id,
			tokenHash,
			idempotencyKey: crypto.randomUUID(),
		});
		const pGetCatalog = store._pGetCampaignContentCatalog.bind(store);
		let releaseCatalog;
		let markCatalogStarted;
		const catalogStarted = new Promise(resolve => markCatalogStarted = resolve);
		const catalogGate = new Promise(resolve => releaseCatalog = resolve);
		store._pGetCampaignContentCatalog = async args => {
			markCatalogStarted();
			await catalogGate;
			return pGetCatalog(args);
		};

		const pending = store.pCreateAndActivateRulesPolicy({
			accountId: coDm.id,
			campaignId: campaign.id,
			policy: createDefaultCampaignRulesPolicy(),
			expectedActiveRulesVersionId: null,
			idempotencyKey: crypto.randomUUID(),
		});
		await catalogStarted;
		await store.pRemoveMember({
			accountId: account.id,
			campaignId: campaign.id,
			membershipId: membership.id,
			idempotencyKey: crypto.randomUUID(),
		});
		releaseCatalog();

		await expect(pending).rejects.toEqual(expect.objectContaining({code: "CAMPAIGN_NOT_FOUND"}));
		expect(store._rulesVersions.size).toBe(0);
	});
});
