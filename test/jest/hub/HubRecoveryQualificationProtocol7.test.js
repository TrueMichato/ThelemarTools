import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {getIsolatedGitEnv} from "./git-test-utils.js";
import {
	COUNTER_PACK_OPERATION_KINDS,
	FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH,
	NAMED_MODIFIER_V2_OPERATION_KINDS,
	getEffectTemplateIds,
	makeFallbackCSourceTemplateContracts,
	makeRecoveryContract,
	writeRecoverySourceDeclarations,
} from "./release-recovery-fixtures.js";
import {normalizeRecoveryFallbackDescriptor} from "../../../server/scripts/check-recovery-compatibility.mjs";

const repoRoot = path.resolve(new URL("../../..", import.meta.url).pathname);
const CAMPAIGN_ID = "6d35c39f-4aef-4b8a-9586-75a6e9bbaf03";
const SYNTHETIC_ID = "0b6c1f7e-1111-4a2b-9c3d-4e5f60718293";
const CATALOG_2_RULES = ["peer-targeting.enabled", "inventory.stash.self-service-withdrawals"];
const NAMED_MODIFIER_WORKFLOWS = ["namedModifierV2History", "namedModifierExactReplay", "namedModifierPrivacy", "protocol6ClientFence"];
const RULES_POLICY_WORKFLOWS = ["activeCatalog2Context", "historicalCatalog2Read", "stashWithdrawReplay", "peerTargetingOffEnforced"];
/** Every version-2 kind the real source declares, in source order: the named-modifier kinds, then the counter pack. */
const ALL_OPERATION_KINDS = Object.freeze([...NAMED_MODIFIER_V2_OPERATION_KINDS, ...COUNTER_PACK_OPERATION_KINDS]);
const DESCRIPTOR_V2_KEYS = ["descriptorVersion", "sourceTemplateContracts", "namedModifierOperationKinds", "rulesCatalogVersions", "legacyPeerTargetingKey"];

/** The fallback template-contract declaration this checkout carries, parsed as the release helper reads it. */
function getRealTemplateDeclaration () {
	return JSON.parse(fs.readFileSync(path.join(repoRoot, FALLBACK_TEMPLATE_CONTRACTS_SOURCE_PATH), "utf8"));
}

function getRealTemplateContracts () {
	const {sourceTemplateContracts, effectTemplateIds} = getRealTemplateDeclaration();
	return {sourceTemplateContracts, effectTemplateIds};
}

function runGit (args, cwd) {
	const result = spawnSync("git", args, {cwd, encoding: "utf8", env: getIsolatedGitEnv(process.env)});
	if (result.status !== 0) throw new Error(result.stderr || `git exited ${result.status}`);
	return result.stdout.trim();
}

function getConfiguration () {
	return {
		HUB_PEER_SOURCE_COSTS_CAMPAIGN_IDS: CAMPAIGN_ID,
		HUB_MULTI_TARGET_OPERATIONS_CAMPAIGN_IDS: "",
		HUB_AUTH_PROVIDERS: "github,google",
		HUB_AUTH_EMERGENCY_DISABLED_PROVIDERS: "",
		HUB_IDENTITY_RETENTION_REQUIRED_PROVIDERS: "github",
	};
}

function semanticSource (body) {
	return [
		"export const SEMANTIC_MODIFIER_OPERATION_VERSION = 2;",
		body,
		"export const SEMANTIC_MODIFIER_PROTOCOL_MARKER = \"_hubNamedModifierProtocolVersion\";",
	].join("\n");
}

/**
 * Commits a protocol-7 fallback (declared kinds, the real catalog-2 rules module and the real template-contract
 * declaration, each copied from this checkout) and a candidate on top. `campaignRules` / `templateContracts` override
 * the copied text; `isWithRulesModule: false` / `isWithTemplateContracts: false` leave the file out of the fallback.
 */
function makeProtocol7FixtureRepo (dir, {
	fallbackKinds = NAMED_MODIFIER_V2_OPERATION_KINDS,
	candidateKinds = NAMED_MODIFIER_V2_OPERATION_KINDS,
	isWithRulesModule = true,
	isWithTemplateContracts = true,
	campaignRules,
	templateContracts,
} = {}) {
	runGit(["init"], dir);
	runGit(["config", "user.name", "Qualification Test"], dir);
	runGit(["config", "user.email", "qualification@example.invalid"], dir);
	// writeRecoverySourceDeclarations writes both protocol-7 source files itself unless given null for one.
	writeRecoverySourceDeclarations(dir, {
		protocol: "7",
		migration: "0016",
		operationKinds: fallbackKinds,
		campaignRules: isWithRulesModule ? campaignRules : null,
		templateContracts: isWithTemplateContracts ? templateContracts : null,
	});
	runGit(["add", "--all"], dir);
	runGit(["commit", "-m", "protocol-7 fallback fixture"], dir);
	const sourceSha = runGit(["rev-parse", "HEAD"], dir);
	const sourceTreeSha = runGit(["rev-parse", "HEAD^{tree}"], dir);
	const tagName = "hub-fallback-p7-20261101";
	runGit(["tag", "-a", tagName, "-m", "qualified protocol-7 fallback"], dir);
	const tagObjectSha = runGit(["rev-parse", `refs/tags/${tagName}`], dir);
	writeRecoverySourceDeclarations(dir, {protocol: "7", migration: "0016", operationKinds: candidateKinds});
	fs.writeFileSync(path.join(dir, "candidate-marker.txt"), "candidate\n");
	runGit(["add", "."], dir);
	runGit(["commit", "-m", "protocol-7 candidate fixture"], dir);
	return {sourceSha, sourceTreeSha, tagName, tagObjectSha, candidateSha: runGit(["rev-parse", "HEAD"], dir)};
}

/** What one fallback-side protocol-7 leg (b-driver phase p7-stash-off / p7-stash-on) returns on success. */
function makeLegResult (stashSelfServiceWithdraw, {kinds = NAMED_MODIFIER_V2_OPERATION_KINDS, ...overrides} = {}) {
	return {
		phase: stashSelfServiceWithdraw ? "p7-stash-on" : "p7-stash-off",
		switches: {rulesPolicy: true, stashSelfServiceWithdraw},
		observations: {
			catalog2Fixture: true,
			withdrawReplay: true,
			legacyPeerTargetingKey: true,
			kindsVerified: [...kinds],
		},
		workflows: Object.fromEntries([...NAMED_MODIFIER_WORKFLOWS, ...RULES_POLICY_WORKFLOWS].map(key => [key, true])),
		checkCount: 40,
		...overrides,
	};
}

describe("Campaign Hub protocol-7 fallback qualification", () => {
	let p7;
	let kindTable;
	let harness;
	let dir;
	let fixture;
	let originalEnv;

	beforeAll(async () => {
		originalEnv = {...process.env};
		const isolatedEnv = getIsolatedGitEnv(process.env);
		for (const key of Object.keys(process.env)) if (!(key in isolatedEnv)) delete process.env[key];
		Object.assign(process.env, isolatedEnv);
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-p7-"));
		fixture = makeProtocol7FixtureRepo(dir);
		// Imported dynamically so a missing module fails each named case rather than the whole file.
		p7 = await import("../../../server/scripts/recovery-qualification/p7-contract.mjs");
		kindTable = await import("../../../server/scripts/recovery-qualification/named-modifier-kinds.mjs");
		harness = await import("../../../server/scripts/qualify-recovery-fallback.mjs");
	});

	afterAll(() => {
		fs.rmSync(dir, {recursive: true, force: true});
		for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
		Object.assign(process.env, originalEnv);
	});

	it("parses the declared kinds with the release helper's closed-literal rule", () => {
		const real = fs.readFileSync(path.join(repoRoot, "js/hub/hub-semantic-operations.js"), "utf8");
		expect(p7.parseSemanticModifierOperationKinds(real)).toEqual([...ALL_OPERATION_KINDS]);
		const reversed = semanticSource(`export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([${[...NAMED_MODIFIER_V2_OPERATION_KINDS].reverse().map(kind => `"${kind}"`).join(", ")}]);`);
		expect(p7.parseSemanticModifierOperationKinds(reversed)).toEqual([...NAMED_MODIFIER_V2_OPERATION_KINDS].reverse());

		const reject = body => expect(() => p7.parseSemanticModifierOperationKinds(semanticSource(body)));
		reject("export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([...BASE_KINDS, \"hp.temp_grant\"]);").toThrow(/closed literal/);
		reject("export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([HP_TEMP_GRANT]);").toThrow(/closed literal/);
		reject("export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([\"hp.temp_grant\", \"hp.temp_grant\"]);").toThrow(/duplicate/);
		reject("export const OTHER = 1;").toThrow(/exactly once/);
		reject([
			"export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([\"hp.temp_grant\"]);",
			"export const SEMANTIC_MODIFIER_OPERATION_KINDS = Object.freeze([\"named_modifier.add\"]);",
		].join("\n")).toThrow(/exactly once/);
	});

	it("reads the catalog versions, catalog-2 rules and legacy key from the fallback rules module", () => {
		const real = fs.readFileSync(path.join(repoRoot, "js/hub/hub-campaign-rules.js"), "utf8");
		expect(p7.parseCampaignRulesCatalog(real)).toEqual({catalogVersions: [1, 2], catalog2Rules: CATALOG_2_RULES, legacyPeerTargetingKey: true});
		expect(() => p7.parseCampaignRulesCatalog("export const X = 1;")).toThrow(/SUPPORTED_CAMPAIGN_RULES_CATALOG_VERSIONS/);
	});

	it("covers every declared kind with one {write, read} row and fails closed naming an uncovered kind", () => {
		const table = kindTable.NAMED_MODIFIER_KIND_TABLE;
		expect(Object.keys(table)).toEqual([...ALL_OPERATION_KINDS]);
		for (const kind of ALL_OPERATION_KINDS) {
			expect(typeof table[kind]?.write).toBe("function");
			expect(typeof table[kind]?.read).toBe("function");
		}
		expect(() => p7.assertKindTableCovers([...ALL_OPERATION_KINDS], table)).not.toThrow();
		expect(() => p7.assertKindTableCovers([...ALL_OPERATION_KINDS, "hp.future_kind"], table))
			.toThrow(/"hp\.future_kind" has no candidate writer/);
		const readerless = {...table, "hp.temp_grant": {write: table["hp.temp_grant"].write}};
		expect(() => p7.assertKindTableCovers([...ALL_OPERATION_KINDS], readerless)).toThrow(/"hp\.temp_grant" has no fallback reader/);
		// Dropping one counter row from a copy of the table fails closed naming exactly that kind.
		const withoutHitDiceRestore = Object.fromEntries(Object.entries(table).filter(([kind]) => kind !== "hit_dice.restore"));
		expect(() => p7.assertKindTableCovers([...ALL_OPERATION_KINDS], withoutHitDiceRestore)).toThrow(/"hit_dice\.restore" has no candidate writer/);
		const counterReaderless = {...table, "death_save.set": {write: table["death_save.set"].write}};
		expect(() => p7.assertKindTableCovers([...ALL_OPERATION_KINDS], counterReaderless)).toThrow(/"death_save\.set" has no fallback reader/);
	});

	it("emits every kind the real source tree declares, in source order, in namedModifierHistory", () => {
		const preflight = harness.getProtocol7Preflight({sourceSha: runGit(["rev-parse", "HEAD"], repoRoot), cwd: repoRoot});
		expect(preflight.operationKinds).toEqual([...ALL_OPERATION_KINDS]);
		expect(preflight.fallbackDescriptor.namedModifierOperationKinds).toEqual([...ALL_OPERATION_KINDS]);
		const fields = p7.getProtocol7RunFields({
			baseContract: harness.getQualificationContract(),
			baseWorkflows: {},
			preflight,
			legResults: [makeLegResult(false, {kinds: ALL_OPERATION_KINDS}), makeLegResult(true, {kinds: ALL_OPERATION_KINDS})],
			exactConfigurationSha256: "0".repeat(64),
		});
		expect(fields.contract.namedModifierHistory.operationKinds).toEqual([...ALL_OPERATION_KINDS]);
		const unverifiedCounter = [makeLegResult(false, {kinds: ALL_OPERATION_KINDS}), makeLegResult(true, {kinds: ALL_OPERATION_KINDS.filter(kind => kind !== "hit_dice.restore")})];
		expect(() => p7.getProtocol7RunFields({baseContract: harness.getQualificationContract(), baseWorkflows: {}, preflight, legResults: unverifiedCounter, exactConfigurationSha256: "0".repeat(64)}))
			.toThrow(/"hit_dice\.restore" was not verified/);
	});

	it("fails closed before any Docker work when the fallback declares a kind without a table row", () => {
		const extraDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-p7-extra-"));
		try {
			const extra = makeProtocol7FixtureRepo(extraDir, {fallbackKinds: [...ALL_OPERATION_KINDS, "hp.future_kind"]});
			expect(() => harness.getProtocol7Preflight({sourceSha: extra.sourceSha, cwd: extraDir})).toThrow(/"hp\.future_kind" has no candidate writer/);
			const counterDir = fs.mkdtempSync(path.join(extraDir, "counter-"));
			const counter = makeProtocol7FixtureRepo(counterDir, {fallbackKinds: [...ALL_OPERATION_KINDS]});
			expect(harness.getProtocol7Preflight({sourceSha: counter.sourceSha, cwd: counterDir}).operationKinds).toEqual([...ALL_OPERATION_KINDS]);
			const rulesDir = fs.mkdtempSync(path.join(extraDir, "rulesless-"));
			const rulesless = makeProtocol7FixtureRepo(rulesDir, {isWithRulesModule: false});
			expect(() => harness.getProtocol7Preflight({sourceSha: rulesless.sourceSha, cwd: rulesDir})).toThrow(/hub-campaign-rules\.js/);
		} finally {
			fs.rmSync(extraDir, {recursive: true, force: true});
		}
		const preflight = harness.getProtocol7Preflight({sourceSha: fixture.sourceSha, cwd: dir});
		expect(preflight.operationKinds).toEqual([...NAMED_MODIFIER_V2_OPERATION_KINDS]);
		expect(preflight.rulesCatalog).toEqual({catalogVersions: [1, 2], catalog2Rules: CATALOG_2_RULES, legacyPeerTargetingKey: true});
		expect(normalizeRecoveryFallbackDescriptor(preflight.fallbackDescriptor)).toEqual({
			descriptorVersion: 2,
			sourceTemplateContracts: getRealTemplateDeclaration().sourceTemplateContracts,
			namedModifierOperationKinds: [...NAMED_MODIFIER_V2_OPERATION_KINDS],
			rulesCatalogVersions: [1, 2],
			legacyPeerTargetingKey: true,
		});
	});

	it("copies the fallback's template-contract declaration verbatim into the contract and a v2 descriptor", () => {
		const declaration = getRealTemplateDeclaration();
		expect(declaration.sourceTemplateContracts).toHaveLength(26);
		expect(declaration.effectTemplateIds).toHaveLength(13);
		expect(declaration.sourceTemplateContracts).toEqual(makeFallbackCSourceTemplateContracts());
		expect(declaration.effectTemplateIds).toEqual(getEffectTemplateIds(makeFallbackCSourceTemplateContracts()));

		const preflight = harness.getProtocol7Preflight({sourceSha: runGit(["rev-parse", "HEAD"], repoRoot), cwd: repoRoot});
		expect(preflight.templateContracts).toEqual({sourceTemplateContracts: declaration.sourceTemplateContracts, effectTemplateIds: declaration.effectTemplateIds});
		const fields = p7.getProtocol7RunFields({
			baseContract: harness.getQualificationContract(),
			baseWorkflows: {},
			preflight,
			legResults: [makeLegResult(false, {kinds: ALL_OPERATION_KINDS}), makeLegResult(true, {kinds: ALL_OPERATION_KINDS})],
			exactConfigurationSha256: "0".repeat(64),
		});
		expect(fields.contract.sourceTemplateContracts).toEqual(declaration.sourceTemplateContracts);
		expect(fields.contract.effectTemplateIds).toEqual(declaration.effectTemplateIds);
		// The emitted contract and descriptor are copies: mutating them cannot alias the other or the preflight.
		fields.contract.sourceTemplateContracts[0].effectTemplateId = "spell.mutated.heal";
		expect(preflight.fallbackDescriptor.sourceTemplateContracts[0].effectTemplateId).toBe("spell.cure-wounds.heal");
		expect(preflight.templateContracts.sourceTemplateContracts[0].effectTemplateId).toBe("spell.cure-wounds.heal");

		const descriptor = preflight.fallbackDescriptor;
		expect(Object.keys(descriptor)).toEqual(DESCRIPTOR_V2_KEYS);
		expect(descriptor).toEqual({
			descriptorVersion: 2,
			sourceTemplateContracts: declaration.sourceTemplateContracts,
			namedModifierOperationKinds: [...ALL_OPERATION_KINDS],
			rulesCatalogVersions: [1, 2],
			legacyPeerTargetingKey: true,
		});
		// The fallback's recovery checker accepts it as given: no normalization to B's eight templates.
		expect(normalizeRecoveryFallbackDescriptor(JSON.parse(JSON.stringify(descriptor)))).toEqual(descriptor);
		expect(fields.protocol7.fallbackDescriptor).toEqual(descriptor);
	});

	it("derives the descriptor's legacyPeerTargetingKey from the fallback's exact legacy-key declaration", () => {
		const realRules = fs.readFileSync(path.join(repoRoot, "js/hub/hub-campaign-rules.js"), "utf8");
		const legacyDeclaration = "export const CAMPAIGN_PEER_TARGETING_LEGACY_KEY = \"peerTargeting\";";
		expect(realRules).toContain(legacyDeclaration);
		const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-p7-legacy-"));
		try {
			for (const [label, campaignRules] of [
				["renamed", realRules.replace(legacyDeclaration, "export const CAMPAIGN_PEER_TARGETING_LEGACY_KEY = \"peerTargetingV0\";")],
				["undeclared", realRules.replace(legacyDeclaration, "")],
			]) {
				const repo = fs.mkdtempSync(path.join(legacyDir, `${label}-`));
				const {sourceSha} = makeProtocol7FixtureRepo(repo, {campaignRules});
				const preflight = harness.getProtocol7Preflight({sourceSha, cwd: repo});
				expect(preflight.rulesCatalog.legacyPeerTargetingKey).toBe(false);
				expect(preflight.fallbackDescriptor.legacyPeerTargetingKey).toBe(false);
			}
		} finally {
			fs.rmSync(legacyDir, {recursive: true, force: true});
		}
		expect(harness.getProtocol7Preflight({sourceSha: fixture.sourceSha, cwd: dir}).fallbackDescriptor.legacyPeerTargetingKey).toBe(true);
	});

	it("fails closed before any Docker work when the fallback's template-contract declaration is missing or malformed", () => {
		const pathPattern = /server\/src\/recovery-fallback-template-contracts\.json/;
		const declaration = getRealTemplateDeclaration();
		const templatesDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-recovery-qualification-p7-templates-"));
		try {
			const preflightFor = (label, options) => {
				const repo = fs.mkdtempSync(path.join(templatesDir, `${label}-`));
				const {sourceSha} = makeProtocol7FixtureRepo(repo, options);
				return () => harness.getProtocol7Preflight({sourceSha, cwd: repo});
			};
			expect(preflightFor("missing", {isWithTemplateContracts: false})).toThrow(pathPattern);
			expect(preflightFor("unparseable", {templateContracts: "{\"sourceTemplateContracts\": ["})).toThrow(pathPattern);
			expect(preflightFor("not-object", {templateContracts: "[]"})).toThrow(pathPattern);
			expect(preflightFor("empty-contracts", {templateContracts: {...declaration, sourceTemplateContracts: []}})).toThrow(pathPattern);
			expect(preflightFor("no-contracts", {templateContracts: {contractVersion: 1, effectTemplateIds: declaration.effectTemplateIds}})).toThrow(pathPattern);
			expect(preflightFor("empty-effects", {templateContracts: {...declaration, effectTemplateIds: []}})).toThrow(pathPattern);
			expect(preflightFor("object-effects", {templateContracts: {...declaration, effectTemplateIds: {}}})).toThrow(pathPattern);
		} finally {
			fs.rmSync(templatesDir, {recursive: true, force: true});
		}
	});

	it("fails closed instead of emitting a protocol-7 leg whose checkCount is not a positive integer", () => {
		const preflight = harness.getProtocol7Preflight({sourceSha: fixture.sourceSha, cwd: dir});
		const build = legResults => () => p7.getProtocol7RunFields({
			baseContract: harness.getQualificationContract(),
			baseWorkflows: {},
			preflight,
			legResults,
			exactConfigurationSha256: "0".repeat(64),
		});
		expect(build([makeLegResult(false), makeLegResult(true, {checkCount: 1})])).not.toThrow();
		const withoutCheckCount = makeLegResult(true);
		delete withoutCheckCount.checkCount;
		for (const legs of [
			[makeLegResult(false, {checkCount: 0}), makeLegResult(true)],
			[makeLegResult(false), withoutCheckCount],
			[makeLegResult(false), makeLegResult(true, {checkCount: -3})],
			[makeLegResult(false), makeLegResult(true, {checkCount: 1.5})],
			[makeLegResult(false), makeLegResult(true, {checkCount: "40"})],
			[makeLegResult(false), makeLegResult(true, {checkCount: true})],
		]) {
			expect(build(legs)).toThrow(/checkCount/);
			expect(() => p7.getProtocol7Observations(legs)).toThrow(/p7-stash-o(ff|n).*checkCount/);
		}
	});

	it("builds namedModifierHistory and rulesPolicyHistory only from passed observations", () => {
		const kinds = [...NAMED_MODIFIER_V2_OPERATION_KINDS].reverse();
		const rulesCatalog = {catalogVersions: [1, 2], catalog2Rules: CATALOG_2_RULES, legacyPeerTargetingKey: true};
		const observations = p7.getProtocol7Observations([makeLegResult(false, {kinds}), makeLegResult(true, {kinds})]);
		const templateContracts = getRealTemplateContracts();
		const contract = p7.getProtocol7Contract({baseContract: harness.getQualificationContract(), operationKinds: kinds, rulesCatalog, templateContracts, observations});
		expect(contract.namedModifierHistory).toEqual({
			capability: "character.named_modifier_actions.v2",
			operationVersion: 2,
			protocolMarker: "_hubNamedModifierProtocolVersion",
			operationKinds: kinds,
		});
		expect(Object.keys(contract.namedModifierHistory)).toHaveLength(4);
		for (const key of NAMED_MODIFIER_WORKFLOWS) expect(contract.workflows[key]).toBe(true);
		expect(contract.rulesPolicyHistory).toEqual({
			catalogVersions: [1, 2],
			catalog2Rules: CATALOG_2_RULES,
			legacyPeerTargetingKey: true,
			workflows: Object.fromEntries(RULES_POLICY_WORKFLOWS.map(key => [key, true])),
			switchStatesQualified: {rulesPolicy: [true], stashSelfServiceWithdraw: [false, true]},
		});
		const {namedModifierHistory, rulesPolicyHistory, ...rest} = contract;
		expect(namedModifierHistory && rulesPolicyHistory).toBeTruthy();
		// Apart from the two protocol-7 blocks, only the declared templates and the protocol-7 workflows differ from B's.
		expect(Object.keys(rest)).toEqual(Object.keys(harness.getQualificationContract()));
		expect({...rest, workflows: Object.fromEntries(Object.entries(rest.workflows).filter(([key]) => !NAMED_MODIFIER_WORKFLOWS.includes(key)))})
			.toEqual({...harness.getQualificationContract(), ...templateContracts});

		const notObserved = p7.getProtocol7Observations([
			makeLegResult(false),
			makeLegResult(true, {workflows: {...makeLegResult(true).workflows, namedModifierExactReplay: false}}),
		]);
		expect(() => p7.getProtocol7Contract({baseContract: harness.getQualificationContract(), operationKinds: [...NAMED_MODIFIER_V2_OPERATION_KINDS], rulesCatalog, templateContracts, observations: notObserved}))
			.toThrow(/namedModifierExactReplay/);
		const unverifiedKind = p7.getProtocol7Observations([makeLegResult(false), makeLegResult(true, {kinds: NAMED_MODIFIER_V2_OPERATION_KINDS.slice(0, 5)})]);
		expect(() => p7.getProtocol7Contract({baseContract: harness.getQualificationContract(), operationKinds: [...NAMED_MODIFIER_V2_OPERATION_KINDS], rulesCatalog, templateContracts, observations: unverifiedKind}))
			.toThrow(/"hp\.temp_grant" was not verified/);
		// A protocol-7 contract never falls back to B's hard-coded templates.
		expect(() => p7.getProtocol7Contract({baseContract: harness.getQualificationContract(), operationKinds: kinds, rulesCatalog, observations}))
			.toThrow(/template-contract/);
	});

	it("cannot emit rulesPolicyHistory without the catalog-2 fixture or with a missing switch state", () => {
		const rulesCatalog = {catalogVersions: [1, 2], catalog2Rules: CATALOG_2_RULES, legacyPeerTargetingKey: true};
		const build = legs => () => p7.getRulesPolicyHistory({rulesCatalog, observations: p7.getProtocol7Observations(legs)});
		expect(build([makeLegResult(false), makeLegResult(true)])).not.toThrow();
		const noFixture = makeLegResult(true);
		noFixture.observations.catalog2Fixture = false;
		expect(build([makeLegResult(false), noFixture])).toThrow(/catalog-2 rules fixture/);
		expect(build([makeLegResult(false)])).toThrow(/stashSelfServiceWithdraw.*\[false, ?true\]/);
		expect(build([makeLegResult(true)])).toThrow(/stashSelfServiceWithdraw.*\[false, ?true\]/);
		expect(build([])).toThrow(/catalog-2 rules fixture|stashSelfServiceWithdraw/);
		const rulesOff = makeLegResult(true, {switches: {rulesPolicy: false, stashSelfServiceWithdraw: true}});
		expect(build([makeLegResult(false), rulesOff])).toThrow(/rulesPolicy/);
		expect(() => p7.getRulesPolicyHistory({rulesCatalog: {...rulesCatalog, catalogVersions: [1]}, observations: p7.getProtocol7Observations([makeLegResult(false), makeLegResult(true)])}))
			.toThrow(/catalog 2/);
	});

	it("cannot emit rulesPolicyHistory without an observed withdrawal replay", () => {
		const rulesCatalog = {catalogVersions: [1, 2], catalog2Rules: CATALOG_2_RULES, legacyPeerTargetingKey: true};
		const noReplay = makeLegResult(false);
		noReplay.observations.withdrawReplay = false;
		expect(() => p7.getRulesPolicyHistory({rulesCatalog, observations: p7.getProtocol7Observations([noReplay, makeLegResult(true)])})).toThrow(/withdrawal replay/);
		const missingReplay = makeLegResult(true);
		delete missingReplay.observations.withdrawReplay;
		expect(() => p7.getRulesPolicyHistory({rulesCatalog, observations: p7.getProtocol7Observations([makeLegResult(false), missingReplay])})).toThrow(/withdrawal replay/);
		const replayWorkflow = makeLegResult(true, {workflows: {...makeLegResult(true).workflows, stashWithdrawReplay: false}});
		expect(() => p7.getRulesPolicyHistory({rulesCatalog, observations: p7.getProtocol7Observations([makeLegResult(false), replayWorkflow])})).toThrow(/stashWithdrawReplay/);
	});

	it("finalizes a protocol-7 run record into a manifest release-helper.py accepts", () => {
		const preflight = harness.getProtocol7Preflight({sourceSha: fixture.sourceSha, cwd: dir});
		const configuration = getConfiguration();
		const exactSha = harness.getConfigurationBinding(configuration).sha256;
		const supersetSha = harness.getConfigurationBinding(harness.getSupersetConfiguration(configuration, SYNTHETIC_ID)).sha256;
		const p6Workflows = Object.fromEntries(["healingWord", "layOnHands", "exactReplay", "resourceMirrors", "privacy", "multiTargetLifecycle", "sourceTemplateMatrix"].map(key => [key, true]));
		const protocol7 = p7.getProtocol7RunFields({
			baseContract: harness.getQualificationContract(),
			baseWorkflows: p6Workflows,
			preflight,
			legResults: [makeLegResult(false), makeLegResult(true)],
			exactConfigurationSha256: exactSha,
		});
		const runRecord = {
			schemaVersion: harness.RUN_SCHEMA_VERSION,
			status: "passed",
			type: harness.QUALIFICATION_TYPE,
			runId: "hub-bq-p7-test",
			startedAt: "2026-11-01T00:00:00.000Z",
			completedAt: "2026-11-01T00:09:00.000Z",
			runner: {commit: fixture.candidateSha, files: {}, node: process.version},
			source: {sha: fixture.sourceSha, treeSha: fixture.sourceTreeSha, protocolVersion: "7", requiredMigrationVersion: "0016"},
			candidate: {sha: fixture.candidateSha, protocolVersion: "7", requiredMigrationVersion: "0016"},
			schemaCompatibleThrough: "0016",
			images: {bff: `sha256:${"1".repeat(64)}`, static: `sha256:${"2".repeat(64)}`, operations: `sha256:${"3".repeat(64)}`},
			contract: protocol7.contract,
			configurationProfile: "resolved",
			configuration,
			configurationBinding: harness.getConfigurationBinding(configuration),
			syntheticCampaignId: SYNTHETIC_ID,
			supersetConfigurationBinding: harness.getConfigurationBinding(harness.getSupersetConfiguration(configuration, SYNTHETIC_ID)),
			phases: [
				{name: "candidate-writes", configurationProfile: "superset", configurationSha256: supersetSha},
				{name: "fallback-superset", configurationProfile: "superset", configurationSha256: supersetSha},
				{name: "fallback-exact", configurationProfile: "exact", configurationSha256: exactSha},
				...protocol7.phases,
			],
			workflows: protocol7.workflows,
			protocol7: protocol7.protocol7,
			checkCount: 360,
			checks: [],
			stages: {},
		};
		expect(protocol7.phases.map(phase => [phase.name, phase.configurationProfile, phase.switches])).toEqual([
			["fallback-p7-stash-off", "exact", {rulesPolicy: true, stashSelfServiceWithdraw: false}],
			["fallback-p7-stash-on", "exact", {rulesPolicy: true, stashSelfServiceWithdraw: true}],
		]);
		for (const key of [...NAMED_MODIFIER_WORKFLOWS, ...RULES_POLICY_WORKFLOWS]) expect(runRecord.workflows[key]).toBe(true);

		const runFile = path.join(dir, "qualification-run-p7.json");
		harness.writePrivateFile(runFile, runRecord);
		const result = harness.pFinalize({runFile, tagName: fixture.tagName, tagObjectSha: fixture.tagObjectSha, outDir: path.join(dir, "out-p7"), gitRoot: dir});
		expect(result.releaseHelper.status).toBe(0);
		const manifest = JSON.parse(fs.readFileSync(result.manifestPath, "utf8"));
		expect(manifest.source.protocolVersion).toBe("7");
		expect(manifest.contract.namedModifierHistory.operationKinds).toEqual([...NAMED_MODIFIER_V2_OPERATION_KINDS]);
		expect(manifest.contract.sourceTemplateContracts).toEqual(getRealTemplateDeclaration().sourceTemplateContracts);
		expect(manifest.contract.effectTemplateIds).toEqual(getRealTemplateDeclaration().effectTemplateIds);
		for (const phase of protocol7.phases) expect(phase.checkCount).toBe(40);
		// release-helper.py does not validate rulesPolicyHistory yet (lane P, plan G4); until it does, this
		// assertion is what pins the emitted block to the plan's contract shape.
		expect(manifest.contract.rulesPolicyHistory).toEqual({
			catalogVersions: [1, 2],
			catalog2Rules: CATALOG_2_RULES,
			legacyPeerTargetingKey: true,
			workflows: Object.fromEntries(RULES_POLICY_WORKFLOWS.map(key => [key, true])),
			switchStatesQualified: {rulesPolicy: [true], stashSelfServiceWithdraw: [false, true]},
		});
		const evidence = JSON.parse(fs.readFileSync(result.evidencePath, "utf8"));
		expect(evidence.qualificationRun.protocol7.fallbackDescriptor).toEqual(preflight.fallbackDescriptor);
		expect(evidence.qualificationRun.protocol7.legs.map(leg => leg.switches.stashSelfServiceWithdraw)).toEqual([false, true]);

		const base = {tagName: fixture.tagName, tagObjectSha: fixture.tagObjectSha};
		const withoutOnLeg = {...runRecord, phases: runRecord.phases.filter(phase => phase.name !== "fallback-p7-stash-on")};
		expect(() => harness.getFinalArtifacts({...base, runRecord: withoutOnLeg})).toThrow(/fallback-p7-stash-on/);
		const withoutRulesHistory = {...runRecord, contract: {...runRecord.contract, rulesPolicyHistory: undefined}};
		expect(() => harness.getFinalArtifacts({...base, runRecord: withoutRulesHistory})).toThrow(/rulesPolicyHistory/);
		const failedPrivacy = {...runRecord, workflows: {...runRecord.workflows, namedModifierPrivacy: false}};
		expect(() => harness.getFinalArtifacts({...base, runRecord: failedPrivacy})).toThrow(/every workflow/);
		const zeroLeg = {...runRecord, phases: runRecord.phases.map(phase => phase.name === "fallback-p7-stash-on" ? {...phase, checkCount: 0} : phase)};
		expect(() => harness.getFinalArtifacts({...base, runRecord: zeroLeg})).toThrow(/fallback-p7-stash-on.*checkCount/);
		expect(() => harness.getFinalArtifacts({...base, runRecord: {...runRecord, checkCount: 0}})).toThrow(/checkCount/);
	});

	it("keeps the protocol-6 contract free of protocol-7 blocks", () => {
		const contract = harness.getQualificationContract();
		expect(contract).toEqual(makeRecoveryContract());
		expect(contract).not.toHaveProperty("namedModifierHistory");
		expect(contract).not.toHaveProperty("rulesPolicyHistory");
		for (const key of NAMED_MODIFIER_WORKFLOWS) expect(contract.workflows).not.toHaveProperty(key);
	});
});
