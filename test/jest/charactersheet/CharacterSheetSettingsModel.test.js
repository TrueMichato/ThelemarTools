import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {getSheetRuleSettingsModel} from "../../../js/charactersheet/charactersheet-settings-model.js";
import {getCampaignSettingsOverlayFromRulesVersion, evaluateCampaignRules, CAMPAIGN_RULE_PROTOCOL_VERSION} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {CAMPAIGN_RULES_POLICY_CAPABILITY, createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";

const CharacterSheetState = globalThis.CharacterSheetState;

const SUBRULE_KEYS = ["thelemar_carryWeight", "thelemar_jumping", "thelemar_linguisticsBonus", "thelemar_criticalRolls"];

function getModel (state, rulesVersion = null) {
	return getSheetRuleSettingsModel({
		settings: state.getSettings(),
		managedSettingKeys: state.getCampaignManagedSettingKeys(),
		rulesVersion,
	});
}

function installCampaign (state, rulesVersion) {
	state.setCampaignSettingsOverlay(getCampaignSettingsOverlayFromRulesVersion(rulesVersion));
}

function decidedV2 (mutate) {
	const policy = createDefaultCampaignRulesPolicy();
	mutate(policy);
	const rulesVersion = {id: "rules-v2", version: 2, schemaVersion: 2, catalogVersion: 1, rules: policy};
	rulesVersion.ruleDecision = evaluateCampaignRules({
		capabilities: [CAMPAIGN_RULES_POLICY_CAPABILITY],
		personalSettings: {},
		protocolVersion: CAMPAIGN_RULE_PROTOCOL_VERSION,
		rulesVersion,
		surface: "characterOpen",
	});
	return rulesVersion;
}

function rowsBySetting (model) {
	return Object.fromEntries(model.campaignRules.map(row => [row.settingKey, row]));
}

describe("Sheet settings modal model: local character settings", () => {
	it("shows a new character's Thelemar defaults as on", () => {
		const model = getModel(new CharacterSheetState());
		expect(model.isCampaignManaged).toBe(false);
		expect(model.campaignRules).toEqual([]);
		expect(model.controls.enableTgtt).toEqual({value: true, isManaged: false});
		expect(model.controls.exhaustionRules).toEqual({value: "thelemar", isManaged: false});
		for (const key of [...SUBRULE_KEYS, "thelemar_encumbranceTiers"]) {
			expect(model.controls[key]).toEqual({value: true, isManaged: false});
		}
	});

	it("round-trips a character missing sub-toggle keys without rewriting or flipping them", () => {
		const state = new CharacterSheetState();
		state.loadFromJson({name: "Old Save", settings: {exhaustionRules: "2024", allowedSources: null}});
		const before = structuredClone(state.toJson().settings);
		const model = getModel(state);

		// Each control shows what the Sheet actually applies for the missing key.
		for (const key of SUBRULE_KEYS) {
			expect(model.controls[key].value).toBe(state.isTgttSubruleEffective(key));
		}
		expect(model.controls.thelemar_encumbranceTiers.value).toBe(true);
		expect(model.controls.enableTgtt.value).toBe(true);
		// Reading the model writes nothing: the keys stay missing, so no gate changes.
		expect(state.toJson().settings).toEqual(before);
		for (const key of [...SUBRULE_KEYS, "thelemar_encumbranceTiers"]) expect(Object.hasOwn(before, key)).toBe(false);
	});

	it("keeps an explicit false sub-toggle off and an explicit true on", () => {
		const state = new CharacterSheetState();
		state.setSetting("thelemar_jumping", false);
		state.setSetting("thelemar_encumbranceTiers", false);
		const model = getModel(state);
		expect(model.controls.thelemar_jumping.value).toBe(false);
		expect(model.controls.thelemar_encumbranceTiers.value).toBe(false);
		expect(model.controls.thelemar_criticalRolls.value).toBe(true);
	});
});

describe("Sheet settings modal model: campaign rules overlay", () => {
	it("marks governed settings campaign-managed with effective, configured and reason, without persisting them", () => {
		const state = new CharacterSheetState();
		state.setSetting("exhaustionRules", "2024");
		const rulesVersion = {
			id: "legacy-1",
			version: 1,
			schemaVersion: 1,
			catalogVersion: 1,
			rules: {enableTgtt: false, exhaustionRules: "thelemar", thelemar_jumping: true, thelemar_criticalRolls: false},
		};
		installCampaign(state, rulesVersion);
		const model = getModel(state, rulesVersion);

		expect(model.isCampaignManaged).toBe(true);
		expect(model.note).toMatch(/not saved/);
		expect(model.controls.enableTgtt).toEqual({value: false, isManaged: true});
		expect(model.controls.thelemar_jumping).toEqual({value: false, isManaged: true});
		expect(model.controls.exhaustionRules).toEqual({value: "2024", isManaged: true});

		const rows = rowsBySetting(model);
		expect(Object.keys(rows).sort()).toEqual([
			"enableTgtt", "exhaustionRules", "thelemar_carryWeight", "thelemar_criticalRolls",
			"thelemar_encumbranceTiers", "thelemar_jumping", "thelemar_linguisticsBonus",
		]);
		expect(rows.thelemar_jumping).toMatchObject({state: "inert", effectiveLabel: "Off", configuredLabel: "On"});
		expect(rows.thelemar_jumping.reason).toMatch(/Thelemar \(TGTT\) rules are off/);
		expect(rows.thelemar_criticalRolls).toMatchObject({state: "applied", effectiveLabel: "Off", configuredLabel: null, reason: null});
		expect(rows.exhaustionRules).toMatchObject({state: "inert", effectiveLabel: "2024", configuredLabel: "Thelemar"});
		expect(rows.exhaustionRules.reason).toMatch(/Thelemar \(TGTT\) rules are off/);

		const saved = state.toJson().settings;
		expect(saved.exhaustionRules).toBe("2024");
		expect(saved.enableTgtt).toBe(true);
		expect(saved.thelemar_jumping).toBe(true);
	});

	it("labels a schema-v2 decision's exhaustion system and omits configured when it matches", () => {
		const state = new CharacterSheetState();
		const rulesVersion = decidedV2(policy => {
			policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2014";
		});
		installCampaign(state, rulesVersion);
		const rows = rowsBySetting(getModel(state, rulesVersion));
		expect(rows.exhaustionRules).toMatchObject({state: "applied", effectiveLabel: "2014", configuredLabel: null});
		expect(rows.enableTgtt).toMatchObject({effectiveLabel: "On", configuredLabel: null});
	});

	it("stops marking settings managed once the campaign overlay is cleared", () => {
		const state = new CharacterSheetState();
		const rulesVersion = {id: "legacy-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules: {enableTgtt: false}};
		installCampaign(state, rulesVersion);
		state.clearCampaignSettingsOverlay();
		const model = getModel(state, null);
		expect(model.isCampaignManaged).toBe(false);
		expect(model.campaignRules).toEqual([]);
		expect(model.controls.enableTgtt).toEqual({value: true, isManaged: false});
	});
});

describe("Sheet settings modal: campaign-managed controls", () => {
	let CharacterSheetPage;
	let savedWindow;
	let savedDocument;

	const makeElement = () => ({
		className: "",
		textContent: "",
		dataset: {},
		children: [],
		append (...els) { this.children.push(...els); },
	});

	beforeAll(async () => {
		savedWindow = globalThis.window;
		savedDocument = globalThis.document;
		globalThis.window = {
			addEventListener: () => {},
			dispatchEvent: () => {},
			location: {search: ""},
			matchMedia: () => ({matches: false, addEventListener: () => {}}),
		};
		globalThis.document = {
			createElement: makeElement,
			querySelector: () => null,
			querySelectorAll: () => [],
			getElementById: () => null,
			addEventListener: () => {},
			body: {classList: {add () {}, remove () {}}},
		};
		await import("../../../js/charactersheet/charactersheet.js");
		CharacterSheetPage = globalThis.CharacterSheetPage;
	});

	afterAll(() => {
		globalThis.window = savedWindow;
		globalThis.document = savedDocument;
	});

	const getCampaignModel = () => {
		const state = new CharacterSheetState();
		const rulesVersion = {id: "legacy-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules: {enableTgtt: false, thelemar_jumping: true}};
		installCampaign(state, rulesVersion);
		return getModel(state, rulesVersion);
	};

	it("disables only the campaign-governed controls", () => {
		const selectors = [
			"#settings-thelemar-all", "#settings-exhaustion-rules", "#settings-thelemar-carry",
			"#settings-thelemar-encumbrance-tiers", "#settings-thelemar-jumping",
			"#settings-thelemar-linguistics", "#settings-thelemar-crits", "#settings-thelemar-asifeat",
		];
		const controls = Object.fromEntries(selectors.map(sel => [sel, {disabled: false, title: ""}]));
		const modalInner = {querySelector: sel => controls[sel] || null};
		const page = Object.create(CharacterSheetPage.prototype);

		page._disableCampaignManagedSettingControls(modalInner, getModel(new CharacterSheetState()));
		expect(Object.values(controls).every(control => !control.disabled)).toBe(true);

		const model = getCampaignModel();
		page._disableCampaignManagedSettingControls(modalInner, model);
		for (const sel of selectors.slice(0, -1)) expect(controls[sel]).toEqual({disabled: true, title: model.note});
		expect(controls["#settings-thelemar-asifeat"].disabled).toBe(false);
	});

	it("renders one read-only row per governed setting with configured value and reason", () => {
		const page = Object.create(CharacterSheetPage.prototype);
		expect(page._getSettingsCampaignRulesBlock(getModel(new CharacterSheetState())).children).toEqual([]);

		const block = page._getSettingsCampaignRulesBlock(getCampaignModel());
		const [note, ...rows] = block.children;
		expect(note.textContent).toMatch(/Managed by the active campaign/);
		expect(rows).toHaveLength(7);
		const jumping = rows.find(row => row.dataset.settingKey === "thelemar_jumping");
		expect(jumping.className).toContain("charsheet__settings-campaign-rule--inert");
		expect(jumping.children.map(el => el.textContent)).toEqual([
			"TGTT jumping",
			"Off (configured: On)",
			expect.stringMatching(/Thelemar \(TGTT\) rules are off/),
		]);
	});
});
