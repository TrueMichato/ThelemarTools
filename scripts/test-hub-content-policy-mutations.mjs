import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";

function replaceExactOnce (source, from, to) {
	assert.equal(source.split(from).length - 1, 1, "Disconnect refresh-reset mutation has stale or ambiguous production reach.");
	process.stdout.write("MATCHED disconnect-refresh-lock-retained exactly one current disconnect refresh-reset callsite.\n");
	return source.replace(from, to);
}

function mutateExactOnce (name, from, to, reach) {
	return source => {
		assert.equal(source.split(from).length - 1, 1, `${name} mutation has stale or ambiguous production reach.`);
		process.stdout.write(`MATCHED ${name} exactly one ${reach}.\n`);
		return source.replace(from, to);
	};
}

async function loadVariant ({name, mutations = {}}) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), `hub-content-mutation-${name}-`));
	await Promise.all([
		fs.cp(path.resolve("js/hub"), path.join(root, "js/hub"), {recursive: true}),
		fs.cp(path.resolve("server/src"), path.join(root, "server/src"), {recursive: true}),
		fs.cp(path.resolve("server/data"), path.join(root, "server/data"), {recursive: true}),
		fs.mkdir(path.join(root, "js/charactersheet"), {recursive: true}),
	]);
	await Promise.all([
		fs.copyFile(
			path.resolve("js/charactersheet/charactersheet.js"),
			path.join(root, "js/charactersheet/charactersheet.js"),
		),
		fs.writeFile(path.join(root, "package.json"), JSON.stringify({type: "module"})),
	]);
	for (const [relativePath, mutate] of Object.entries(mutations)) {
		const filePath = path.join(root, relativePath);
		const source = await fs.readFile(filePath, "utf8");
		const mutated = mutate(source);
		if (mutated === source) throw new Error(`${name} mutation did not match ${relativePath}.`);
		await fs.writeFile(filePath, mutated);
	}
	return {
		root,
		pImport: relativePath => import(`${pathToFileURL(path.join(root, relativePath)).href}?variant=${encodeURIComponent(name)}`),
		cleanup: () => fs.rm(root, {recursive: true, force: true}),
	};
}

async function probeFiltering (variant) {
	const {filterCampaignContentEntities} = await variant.pImport("js/hub/hub-content-policy.js");
	const entities = [
		{name: "Allowed", source: "PHB", edition: "classic", __prop: "spell"},
		{name: "Denied", source: "XPHB", edition: "one", __prop: "spell"},
	];
	const filtered = filterCampaignContentEntities({
		contentPolicy: {version: 1, sources: ["PHB"], species: [], editions: ["2014"]},
		entities,
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.deepEqual(filtered.map(entity => entity.name), ["Allowed"], "a disallowed picker candidate survived filtering");
}

async function probeGrandfathering (variant) {
	const {getCharacterCampaignContentMutationCompliance} = await variant.pImport("js/hub/hub-content-policy.js");
	const spell = {name: "Legacy spell", source: "XPHB", edition: "one"};
	const before = {spellcasting: {spellsKnown: [{...spell, alwaysPrepared: true}]}};
	const after = {spellcasting: {spellsKnown: [{...spell}]}};
	const report = getCharacterCampaignContentMutationCompliance({
		contentPolicy: {version: 1, sources: ["PHB"], species: [], editions: ["2014"]},
		before,
		after,
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.equal(report.total, 0, "mutable client provenance turned grandfathered content into a new admission");
}

async function probeEditionSpoofing (variant) {
	const {evaluateCampaignContentEntity} = await variant.pImport("js/hub/hub-content-policy.js");
	const result = evaluateCampaignContentEntity({
		contentPolicy: {version: 1, sources: [], species: [], editions: ["2014"]},
		entity: {name: "Spoofed feat", source: "XPHB", edition: "classic"},
		kind: "feat",
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.equal(result.isAllowed, false, "client edition metadata overrode the authoritative source catalog");
}

async function probeCaseVariantSource (variant) {
	const {evaluateCampaignContentEntity} = await variant.pImport("js/hub/hub-content-policy.js");
	const result = evaluateCampaignContentEntity({
		contentPolicy: {version: 1, sources: [], species: [], editions: ["2024"]},
		entity: {name: "Case-variant feat", source: "phb", edition: "one"},
		kind: "feat",
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.equal(result.isAllowed, false, "a case-variant source bypassed canonical edition lookup");
}

async function probeSourceBearingFeature (variant) {
	const {getCharacterCampaignContentMutationCompliance} = await variant.pImport("js/hub/hub-content-policy.js");
	const report = getCharacterCampaignContentMutationCompliance({
		contentPolicy: {version: 1, sources: ["XPHB"], species: [], editions: ["2024"]},
		before: {features: []},
		after: {features: [{name: "Action Surge", source: "PHB", edition: "classic", featureType: "Class"}]},
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.ok(report.total > 0, "a source-bearing non-optional feature bypassed admission");
}

async function probeDerivedFeatureLevelFence (variant) {
	const {getCharacterCampaignContentMutationCompliance} = await variant.pImport("js/hub/hub-content-policy.js");
	const before = {classes: [{name: "Fighter", source: "XPHB", level: 1}], features: []};
	const getReport = after => getCharacterCampaignContentMutationCompliance({
		contentPolicy: {version: 1, sources: ["PHB"], species: [], editions: ["2014"]},
		before,
		after,
		availableSources: ["PHB", "XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.equal(getReport({
		classes: [{name: "Fighter", source: "XPHB", level: 1}],
		features: [{name: "Fighting Style", source: "XPHB", edition: "one", featureType: "Class"}],
	}).total, 0, "an unchanged legacy class could not persist deterministic feature repair");
	assert.ok(getReport({
		classes: [{name: "Fighter", source: "XPHB", level: 2}],
		features: [{name: "Action Surge", source: "XPHB", edition: "one", featureType: "Class"}],
	}).total > 0, "a legacy class level-up inherited the old feature exemption");
}

async function probeOfficialSourceProtection (variant) {
	const {pGetCampaignContentCatalog} = await variant.pImport("server/src/campaign-content-policy.js");
	const catalog = await pGetCampaignContentCatalog({
		brewBundle: {
			content: [{
				body: {
					_meta: {edition: "one"},
					feat: [{name: "Campaign feat referencing PHB", source: "PHB"}],
				},
			}],
		},
	});
	assert.equal(catalog.sourceEditions.PHB, "2014", "campaign brew overwrote an official source edition");
}

async function probeGrandfatheredReplacement (variant) {
	const {getCharacterCampaignContentMutationCompliance} = await variant.pImport("js/hub/hub-content-policy.js");
	const before = {race: {name: "High", source: "PHB", _baseName: "Elf", _baseSource: "PHB"}};
	const after = structuredClone(before);
	after.race._baseSource = "XPHB";
	const report = getCharacterCampaignContentMutationCompliance({
		contentPolicy: {version: 1, sources: ["PHB"], species: [], editions: ["2014"]},
		before,
		after,
		availableSources: ["PHB", "XPHB"],
		availableSpecies: ["Elf (High)|PHB", "Elf (High)|XPHB"],
		sourceEditions: {PHB: "2014", XPHB: "2024"},
	});
	assert.ok(report.total > 0, "a species identity replacement inherited the old content exemption");
}

async function probeVersionFence (variant) {
	const {assertCampaignContentPolicyVersion} = await variant.pImport("server/src/campaign-content-policy.js");
	assert.throws(
		() => assertCampaignContentPolicyVersion({
			contentPolicy: {version: 1, sources: ["PHB"], species: [], editions: ["2014"]},
			activeRulesVersionId: "rules-current",
			rulesVersionId: "rules-stale",
		}),
		error => error?.code === "RULES_VERSION_STALE",
		"a stale policy pin was accepted",
	);
}

const PLAYER_AUTHORED_CATALOG = Object.freeze({
	sources: ["PHB", "XPHB"],
	species: ["Human|PHB"],
	sourceEditions: {PHB: "2014", XPHB: "2024"},
});
const PLAYER_AUTHORED_OPEN_POLICY = Object.freeze({version: 1, sources: [], species: [], editions: ["2014", "2024"]});

function getPlayerAuthoredCharacter (kind, entity) {
	const character = {
		background: {name: "My Backstory", source: "Custom", _isCustom: true},
		inventory: [{id: "locket", item: {name: "Grandma's Locket", source: "Custom", _isCustom: true, type: "gear"}, quantity: 1}],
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
}

async function pGetPlayerAuthoredGate (variant) {
	const [{evaluateCampaignContentEntity}, {assertCharacterCampaignContentMutation}] = await Promise.all([
		variant.pImport("js/hub/hub-content-policy.js"),
		variant.pImport("server/src/campaign-content-policy.js"),
	]);
	const evaluate = ({entity, kind, contentPolicy = PLAYER_AUTHORED_OPEN_POLICY}) => evaluateCampaignContentEntity({
		contentPolicy,
		entity,
		kind,
		availableSources: PLAYER_AUTHORED_CATALOG.sources,
		availableSpecies: PLAYER_AUTHORED_CATALOG.species,
		sourceEditions: PLAYER_AUTHORED_CATALOG.sourceEditions,
	});
	const assertServerRejects = ({entity, kind, contentPolicy = PLAYER_AUTHORED_OPEN_POLICY, message}) => {
		assert.equal(evaluate({entity, kind, contentPolicy}).isAllowed, false, message);
		assert.throws(
			() => assertCharacterCampaignContentMutation({
				contentPolicy,
				before: {},
				after: getPlayerAuthoredCharacter(kind, entity),
				contentCatalog: PLAYER_AUTHORED_CATALOG,
				rulesVersionId: "rules-1",
			}),
			error => error?.code === "CONTENT_POLICY_VIOLATION"
				&& error.details.report.findings.length > 0
				&& error.details.report.findings.every(finding => finding.entity.kind === kind),
			message,
		);
	};
	for (const kind of ["item", "background"]) {
		assert.equal(
			evaluate({entity: {name: "Mine", source: "Custom", _isCustom: true}, kind}).isAllowed,
			true,
			`a player-authored custom ${kind} lost its exemption`,
		);
	}
	assertCharacterCampaignContentMutation({
		contentPolicy: {version: 1, sources: ["PHB"], species: ["Human|PHB"], editions: ["2014"]},
		before: {},
		after: getPlayerAuthoredCharacter(null, null),
		contentCatalog: PLAYER_AUTHORED_CATALOG,
		rulesVersionId: "rules-1",
	});
	return {assertServerRejects};
}

async function probePlayerAuthoredKinds (variant) {
	const {assertServerRejects} = await pGetPlayerAuthoredGate(variant);
	for (const kind of ["species", "class", "subclass", "feat", "optionalFeature", "spell", "content"]) {
		assertServerRejects({
			entity: {name: `Custom ${kind}`, source: "Custom", _isCustom: true},
			kind,
			message: `a custom-flagged ${kind} inherited the item/background exemption`,
		});
	}
}

async function probePlayerAuthoredFlag (variant) {
	const {assertServerRejects} = await pGetPlayerAuthoredGate(variant);
	for (const kind of ["item", "background"]) {
		for (const flag of [{}, {_isCustom: false}, {_isCustom: "true"}, {_isCustom: 1}]) {
			assertServerRejects({
				entity: {name: `Unmarked ${kind}`, source: "Custom", ...flag},
				kind,
				message: `a Custom-source ${kind} without _isCustom === true was exempted (${JSON.stringify(flag)})`,
			});
		}
	}
}

async function probePlayerAuthoredSource (variant) {
	const {assertServerRejects} = await pGetPlayerAuthoredGate(variant);
	for (const kind of ["item", "background"]) {
		for (const [source, contentPolicy] of [
			["PHB", {version: 1, sources: ["XPHB"], species: [], editions: ["2024"]}],
			["XPHB", {version: 1, sources: ["PHB"], species: [], editions: ["2014"]}],
			["MyPersonalBrew", PLAYER_AUTHORED_OPEN_POLICY],
			["custom", PLAYER_AUTHORED_OPEN_POLICY],
			["CUSTOM", PLAYER_AUTHORED_OPEN_POLICY],
		]) {
			assertServerRejects({
				entity: {name: `Spoofed ${kind}`, source, _isCustom: true},
				kind,
				contentPolicy,
				message: `a custom-flagged ${kind} claiming source ${source} was exempted`,
			});
		}
	}
}

function getCharacterSheetMethod (source, name) {
	const start = source.indexOf(`\t${name} (`);
	if (start < 0) throw new Error(`Character Sheet method "${name}" could not be found.`);
	// Skip destructured/defaulted parameters such as `({before = null, after}) {`: the body opens at the signature's `) {`.
	const signatureEnd = source.indexOf(") {", start);
	if (signatureEnd < 0) throw new Error(`Character Sheet method "${name}" has no body.`);
	const bodyStart = signatureEnd + 2;

	let depth = 0;
	let mode = "code";
	const templateExpressionDepths = [];
	for (let i = bodyStart; i < source.length; ++i) {
		const char = source[i];
		const next = source[i + 1];
		if (mode === "lineComment") {
			if (char === "\n") mode = "code";
			continue;
		}
		if (mode === "blockComment") {
			if (char === "*" && next === "/") {
				mode = "code";
				i++;
			}
			continue;
		}
		if (mode === "singleQuote" || mode === "doubleQuote") {
			if (char === "\\") i++;
			else if (
				(mode === "singleQuote" && char === "'")
				|| (mode === "doubleQuote" && char === "\"")
			) mode = "code";
			continue;
		}
		if (mode === "template") {
			if (char === "\\") {
				i++;
				continue;
			}
			if (char === "`") {
				mode = "code";
				continue;
			}
			if (char === "$" && next === "{") {
				depth++;
				templateExpressionDepths.push(depth);
				mode = "code";
				i++;
			}
			continue;
		}

		if (char === "/" && next === "/") {
			mode = "lineComment";
			i++;
			continue;
		}
		if (char === "/" && next === "*") {
			mode = "blockComment";
			i++;
			continue;
		}
		if (char === "'") {
			mode = "singleQuote";
			continue;
		}
		if (char === "\"") {
			mode = "doubleQuote";
			continue;
		}
		if (char === "`") {
			mode = "template";
			continue;
		}
		if (char === "{") {
			depth++;
			continue;
		}
		if (char !== "}") continue;
		if (templateExpressionDepths.at(-1) === depth) {
			templateExpressionDepths.pop();
			depth--;
			mode = "template";
			continue;
		}
		depth--;
		if (depth === 0) return source.slice(start, i + 1);
	}
	throw new Error(`Character Sheet method "${name}" has an unterminated body.`);
}

function getCharacterSheetLifecycleMethods (source) {
	return [
		getCharacterSheetMethod(source, "_onHubRealtimeConnectionState"),
		getCharacterSheetMethod(source, "_onHubCampaignContextChanged"),
	].join(",\n");
}

async function probeTeardownFence (variant) {
	const source = await fs.readFile(path.join(variant.root, "js/charactersheet/charactersheet.js"), "utf8");
	const methods = getCharacterSheetLifecycleMethods(source);
	// eslint-disable-next-line no-new-func
	const lifecycle = Function("JqueryUtil", `"use strict"; return ({${methods}});`)({doToast: () => {}});
	const refresh = new Promise(() => {});
	const page = {
		...lifecycle,
		_hubCampaignContext: {pRefresh: () => refresh},
		_hubContext: {rulesVersion: {id: "old"}},
		_hubContextGeneration: 0,
		_hubContextRefreshActiveGeneration: null,
		_isHubContextRefreshing: false,
		_isHubContextUnavailable: false,
		_isHubContextRevalidationRequired: false,
		_hubRealtimeGeneration: 0,
		_campaign: {render: () => {}},
		_characterRepository: {clearRealtimeReconciliation: () => {}},
		_currentCharacterId: "private-character",
		_clearHubRules ({isUnavailable = false} = {}) {
			this._hubContext = null;
			this._isHubContextUnavailable = isUnavailable;
		},
		_applyHubContext (context) {
			this._hubContext = context;
		},
		_renderCharacter: () => {},
	};
	page._onHubCampaignContextChanged();
	page._onHubRealtimeConnectionState({state: "closed"});
	assert.equal(page._hubContext, null, "a stale refresh restored policy after disconnect");
	assert.equal(page._isHubContextRefreshing, false, "disconnect left content filtering permanently refresh-locked");
	assert.equal(page._hubContextRefreshActiveGeneration, null, "disconnect retained a stale refresh generation");
}

async function probeAccessLossTeardown (variant) {
	const source = await fs.readFile(path.join(variant.root, "js/charactersheet/charactersheet.js"), "utf8");
	const methods = getCharacterSheetLifecycleMethods(source);
	// eslint-disable-next-line no-new-func
	const lifecycle = Function("JqueryUtil", `"use strict"; return ({${methods}});`)({doToast: () => {}});
	let teardownCalls = 0;
	const page = {
		...lifecycle,
		_hubEffects: null,
		_peerTargeting: null,
		_hubCampaignId: "campaign-1",
		_hubActiveCampaign: {
			pHandleAccessLoss: async ({campaignId}) => {
				assert.equal(campaignId, "campaign-1");
				teardownCalls++;
			},
		},
		_teardownHubRules: () => {},
	};
	page._onHubRealtimeConnectionState({state: "access_lost"});
	await Promise.resolve();
	assert.equal(teardownCalls, 1, "realtime access loss skipped authoritative campaign teardown");
}

async function probeSheetPlayerAuthoredKind (variant) {
	const source = await fs.readFile(path.join(variant.root, "js/charactersheet/charactersheet.js"), "utf8");
	const {filterCampaignContentEntities, getCampaignContentPolicy, getCampaignEntityUid} = await variant.pImport("js/hub/hub-content-policy.js");
	const methods = ["isCampaignContentEntityAllowed", "isCampaignContentMutationAllowed"]
		.map(name => getCharacterSheetMethod(source, name))
		.join(",\n");
	// eslint-disable-next-line no-new-func
	const gate = Function(
		"filterCampaignContentEntities",
		"getCampaignContentPolicy",
		"getCampaignEntityUid",
		`"use strict"; return ({${methods}});`,
	)(filterCampaignContentEntities, getCampaignContentPolicy, getCampaignEntityUid);
	const page = {
		...gate,
		_hubCampaignId: "campaign-1",
		_isCampaignContentAuthorityMissing: () => false,
		_hubContext: {
			rulesVersion: {contentPolicy: {version: 1, sources: ["XPHB"], species: [], editions: ["2024"]}},
			contentCatalog: PLAYER_AUTHORED_CATALOG,
		},
	};
	const item = {name: "Grandma's Locket", source: "Custom", _isCustom: true, type: "gear"};
	const background = {name: "Hedge Witch", source: "Custom", _isCustom: true};

	assert.equal(page.isCampaignContentEntityAllowed(item, {kind: "item"}), true, "the sheet dropped the explicit custom-item kind");
	assert.equal(page.isCampaignContentMutationAllowed({after: item, kind: "item"}), true, "the sheet mutation gate dropped the explicit custom-item kind");
	assert.equal(page.isCampaignContentMutationAllowed({after: background, kind: "background"}), true, "the sheet mutation gate dropped the explicit custom-background kind");
	assert.equal(page.isCampaignContentMutationAllowed({after: {...item, source: "PHB"}, kind: "item"}), false, "a custom-flagged item claiming a disallowed book passed the sheet gate");
	assert.equal(page.isCampaignContentMutationAllowed({after: item, kind: "spell"}), false, "a custom-flagged spell passed the sheet gate");
	assert.equal(page.isCampaignContentEntityAllowed(item), false, "the sheet exempted a custom entity whose kind it was never told");
}

async function probeEntityMutationRefreshFence (variant) {
	const source = await fs.readFile(path.join(variant.root, "js/charactersheet/charactersheet.js"), "utf8");
	const gateStart = source.indexOf("\tisCampaignContentEntityAllowed (");
	const failClosed = source.indexOf(
		"\t\tif (this._isHubContextRefreshing || this._isHubContextUnavailable || this._isHubContextRevalidationRequired) return false;",
		gateStart,
	);
	const localFallback = source.indexOf("\t\tif (!this._hubContext) return true;", gateStart);
	assert.ok(gateStart >= 0 && failClosed > gateStart && localFallback > failClosed, "a missing context failed open before campaign policy revalidation was fenced");
}

const MUTANTS = [
	{
		name: "picker-filter-bypassed",
		probe: probeFiltering,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				"return entities.filter(entity => evaluateCampaignContentEntity({",
				"return entities.filter(entity => !evaluateCampaignContentEntity({",
			),
		},
	},
	{
		name: "grandfathering-trusts-client-provenance",
		probe: probeGrandfathering,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				"\t\tentry.kind,\n\t\tnormalizeComparable(result.entity.uid)",
				"\t\tentry.kind,\n\t\tentry.provenance,\n\t\tnormalizeComparable(result.entity.uid)",
			),
		},
	},
	{
		name: "client-edition-overrides-catalog",
		probe: probeEditionSpoofing,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				"\tif (authoritativeEdition && declaredEdition && authoritativeEdition !== declaredEdition) return null;\n\treturn authoritativeEdition || declaredEdition;",
				"\treturn declaredEdition || authoritativeEdition;",
			),
		},
	},
	{
		name: "case-variant-source-skips-catalog",
		probe: probeCaseVariantSource,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				"\tconst source = getKnownCanonical(rawSource, availableSources) || rawSource;",
				"\tconst source = rawSource;",
			),
		},
	},
	{
		name: "source-bearing-feature-omitted",
		probe: probeSourceBearingFeature,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				/\tfor \(const feature of character\?\.features \|\| \[\]\) \{[\s\S]*?\n\t\}/,
				"\taddAll((character?.features || []).filter(feature => feature?.featureType === \"Optional Feature\"), \"optionalFeature\");",
			),
		},
	},
	{
		name: "derived-feature-level-fence-removed",
		probe: probeDerivedFeatureLevelFence,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				"\n\t\t\t&& Number(clsBefore.level || 0) === Number(clsAfter.level || 0),",
				",",
			),
		},
	},
	{
		name: "campaign-brew-overwrites-official-edition",
		probe: probeOfficialSourceProtection,
		mutations: {
			"server/src/campaign-content-policy.js": source => source.replace(
				/\t\tif \(protectedId\) \{[\s\S]*?\n\t\t\}/,
				"\t\tif (protectedId) {\n\t\t\tif (edition) catalog.sourceEditions.set(protectedId, edition);\n\t\t\treturn protectedId;\n\t\t}",
			),
		},
	},
	{
		name: "grandfathering-ignores-species-identity",
		probe: probeGrandfatheredReplacement,
		mutations: {
			"js/hub/hub-content-policy.js": source => source.replace(
				/function getContentCountKey \(\{entry, result\}\) \{[\s\S]*?\n\}\n\nfunction sortFindings/,
				"function getContentCountKey ({entry}) {\n\treturn `" + "$" + "{entry.kind}\\u0000" + "$" + "{normalizeComparable(entry.uid)}`;\n}\n\nfunction sortFindings",
			),
		},
	},
	{
		name: "disconnect-refresh-lock-retained",
		probe: probeTeardownFence,
		mutations: {
			"js/charactersheet/charactersheet.js": source => replaceExactOnce(source,
				"\t\tthis._hubContextRefreshActiveGeneration = null;\n\t\tthis._isHubContextRefreshing = false;\n\t\t// Exact coverage and unfinished recovery survive transport loss; terminal teardown clears them.\n\t\tthis._isHubContextRevalidationRequired = true;",
				"\t\t// Exact coverage and unfinished recovery survive transport loss; terminal teardown clears them.\n\t\tthis._isHubContextRevalidationRequired = true;",
			),
		},
	},
	{
		name: "access-loss-full-teardown-skipped",
		probe: probeAccessLossTeardown,
		mutations: {
			"js/charactersheet/charactersheet.js": source => source.replace(
				"\t\t\tif (this._hubActiveCampaign?.pHandleAccessLoss) {",
				"\t\t\tif (false && this._hubActiveCampaign?.pHandleAccessLoss) {",
			),
		},
	},
	{
		name: "restrictive-policy-version-fence-removed",
		probe: probeVersionFence,
		mutations: {
			"server/src/campaign-content-policy.js": source => source.replace(
				"\tif (rulesVersionId === activeRulesVersionId) return;",
				"\treturn;",
			),
		},
	},
	{
		name: "custom-content-refresh-fence-disabled",
		probe: probeEntityMutationRefreshFence,
		mutations: {
			"js/charactersheet/charactersheet.js": source => source.replace(
				"\t\tif (this._isHubContextRefreshing || this._isHubContextUnavailable || this._isHubContextRevalidationRequired) return false;\n\t\tif (this._isCampaignContentAuthorityMissing()) return false;\n\t\tif (!this._hubContext) return true;",
				"\t\tif (this._isCampaignContentAuthorityMissing()) return false;\n\t\tif (!this._hubContext) return true;\n\t\tif (this._isHubContextRefreshing || this._isHubContextUnavailable || this._isHubContextRevalidationRequired) return false;",
			),
		},
	},
	{
		name: "player-authored-kind-check-dropped",
		probe: probePlayerAuthoredKinds,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-kind-check-dropped",
				"\treturn _PLAYER_AUTHORED_KINDS.has(kind)\n\t\t&& entity?._isCustom === true",
				"\treturn entity?._isCustom === true",
				"player-authored kind guard",
			),
		},
	},
	...["spell", "feat", "content"].map(kind => ({
		name: `player-authored-kinds-widened-${kind}`,
		probe: probePlayerAuthoredKinds,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				`player-authored-kinds-widened-${kind}`,
				"const _PLAYER_AUTHORED_KINDS = new Set([\"item\", \"background\"]);",
				`const _PLAYER_AUTHORED_KINDS = new Set(["item", "background", "${kind}"]);`,
				"player-authored kind set",
			),
		},
	})),
	{
		name: "player-authored-callsite-ignores-kind",
		probe: probePlayerAuthoredKinds,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-callsite-ignores-kind",
				"\tif (isCampaignPlayerAuthoredContent(entity, resolvedKind)) {",
				"\tif (isCampaignPlayerAuthoredContent(entity, \"item\")) {",
				"evaluateCampaignContentEntity exemption callsite",
			),
		},
	},
	{
		name: "player-authored-custom-flag-dropped",
		probe: probePlayerAuthoredFlag,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-custom-flag-dropped",
				"\t\t&& entity?._isCustom === true\n",
				"",
				"player-authored _isCustom guard",
			),
		},
	},
	{
		name: "player-authored-custom-flag-truthy",
		probe: probePlayerAuthoredFlag,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-custom-flag-truthy",
				"\t\t&& entity?._isCustom === true\n",
				"\t\t&& !!entity?._isCustom\n",
				"player-authored _isCustom guard",
			),
		},
	},
	{
		name: "player-authored-flag-or-source",
		probe: probePlayerAuthoredFlag,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-flag-or-source",
				"\t\t&& entity?._isCustom === true\n\t\t&& typeof entity.source === \"string\"",
				"\t\t&& entity?._isCustom === true\n\t\t|| typeof entity?.source === \"string\"",
				"player-authored _isCustom/source conjunction",
			),
		},
	},
	{
		name: "player-authored-source-check-dropped",
		probe: probePlayerAuthoredSource,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-source-check-dropped",
				"\t\t&& entity?._isCustom === true\n\t\t&& typeof entity.source === \"string\"\n\t\t&& entity.source.trim() === CAMPAIGN_PLAYER_AUTHORED_SOURCE;",
				"\t\t&& entity?._isCustom === true;",
				"player-authored source guard",
			),
		},
	},
	{
		name: "player-authored-source-case-insensitive",
		probe: probePlayerAuthoredSource,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-source-case-insensitive",
				"\t\t&& entity.source.trim() === CAMPAIGN_PLAYER_AUTHORED_SOURCE;",
				"\t\t&& entity.source.trim().toLowerCase() === CAMPAIGN_PLAYER_AUTHORED_SOURCE.toLowerCase();",
				"player-authored source comparison",
			),
		},
	},
	{
		name: "player-authored-kind-or-flag",
		probe: probePlayerAuthoredSource,
		mutations: {
			"js/hub/hub-content-policy.js": mutateExactOnce(
				"player-authored-kind-or-flag",
				"\treturn _PLAYER_AUTHORED_KINDS.has(kind)\n\t\t&& entity?._isCustom === true",
				"\treturn _PLAYER_AUTHORED_KINDS.has(kind)\n\t\t|| entity?._isCustom === true",
				"player-authored kind/_isCustom conjunction",
			),
		},
	},
	{
		name: "sheet-entity-gate-drops-kind",
		probe: probeSheetPlayerAuthoredKind,
		mutations: {
			"js/charactersheet/charactersheet.js": mutateExactOnce(
				"sheet-entity-gate-drops-kind",
				"\t\t\tentities: [entity],\n\t\t\tkind,\n",
				"\t\t\tentities: [entity],\n",
				"isCampaignContentEntityAllowed kind pass-through",
			),
		},
	},
	{
		name: "sheet-entity-gate-defaults-kind-to-item",
		probe: probeSheetPlayerAuthoredKind,
		mutations: {
			"js/charactersheet/charactersheet.js": mutateExactOnce(
				"sheet-entity-gate-defaults-kind-to-item",
				"\t\t\tentities: [entity],\n\t\t\tkind,\n",
				"\t\t\tentities: [entity],\n\t\t\tkind: kind || \"item\",\n",
				"isCampaignContentEntityAllowed kind pass-through",
			),
		},
	},
	{
		name: "sheet-mutation-gate-drops-kind",
		probe: probeSheetPlayerAuthoredKind,
		mutations: {
			"js/charactersheet/charactersheet.js": mutateExactOnce(
				"sheet-mutation-gate-drops-kind",
				"return this.isCampaignContentEntityAllowed(after, {kind});",
				"return this.isCampaignContentEntityAllowed(after);",
				"isCampaignContentMutationAllowed kind forwarding",
			),
		},
	},
];

for (const mutant of MUTANTS) {
	const baseline = await loadVariant({name: `baseline-${mutant.name}`});
	try {
		await mutant.probe(baseline);
	} finally {
		await baseline.cleanup();
	}

	const variant = await loadVariant(mutant);
	try {
		let killed = false;
		try {
			await mutant.probe(variant);
		} catch {
			killed = true;
		}
		if (!killed) throw new Error(`${mutant.name} survived.`);
		process.stdout.write(`${mutant.name}: KILLED\n`);
	} finally {
		await variant.cleanup();
	}
}

process.stdout.write(`${MUTANTS.length}/${MUTANTS.length} campaign content policy mutants killed.\n`);
