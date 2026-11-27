import "../charactersheet/setup.js";
import {PartyTrackerRoot} from "../../../js/dmscreen/partytracker/dmscreen-partytracker.js";
import {evaluateCampaignRules} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {CAMPAIGN_RULES_POLICY_CAPABILITY, createDefaultCampaignRulesPolicy} from "../../../js/hub/hub-campaign-rules.js";

describe("Party Tracker campaign rules", () => {
	it("layers campaign rules for calculations without persisting them into the workspace", () => {
		let context = {
			rulesVersion: {
				id: "rules-1",
				version: 1,
				schemaVersion: 1,
				catalogVersion: 1,
				rules: {
					enableTgtt: true,
					exhaustionRules: "2024",
					thelemar_carryWeight: true,
					thelemar_encumbranceTiers: false,
					thelemar_jumping: true,
					thelemar_linguisticsBonus: false,
					thelemar_criticalRolls: true,
				},
			},
		};
		const board = {
			getHubCampaignContext: () => context,
			getHubCampaignStatus: () => null,
			fireBoardEvent: () => {},
		};
		const root = new PartyTrackerRoot(board, null);
		root.setStateFrom({
			settings: {
				et: false,
				exr: "2014",
				tcw: false,
				tet: true,
				tj: false,
				tlb: true,
				tcr: false,
			},
		});

		expect(root.getSettings()).toMatchObject({
			enableTgtt: true,
			exhaustionRules: "2024",
			thelemar_carryWeight: true,
			thelemar_encumbranceTiers: false,
		});
		expect(root.getSaveableState().settings).toMatchObject({
			et: false,
			exr: "2014",
			tcw: false,
			tet: true,
		});

		context = null;
		root.setHubCampaignContext(null);
		expect(root.getSettings()).toMatchObject({
			enableTgtt: false,
			exhaustionRules: "2014",
			thelemar_carryWeight: false,
			thelemar_encumbranceTiers: true,
		});
	});

	it("uses the schema-v2 decision and makes TGTT subrules inert with the master off", () => {
		const policy = createDefaultCampaignRulesPolicy();
		policy.rules.find(rule => rule.id === "tgtt.enabled").parameters.enabled = false;
		policy.rules.find(rule => rule.id === "rules.exhaustion.system").parameters.system = "2024";
		const rulesVersion = {id: "rules-v2", version: 2, schemaVersion: 2, catalogVersion: 1, rules: policy};
		rulesVersion.ruleDecision = evaluateCampaignRules({
			capabilities: [CAMPAIGN_RULES_POLICY_CAPABILITY],
			personalSettings: {},
			protocolVersion: 4,
			rulesVersion,
			surface: "dmProjection",
		});
		const board = {
			getHubCampaignContext: () => ({rulesVersion}),
			getHubCampaignStatus: () => null,
			fireBoardEvent: () => {},
		};
		const root = new PartyTrackerRoot(board, null);
		expect(root.getSettings()).toMatchObject({
			enableTgtt: false,
			thelemar_carryWeight: false,
			thelemar_jumping: false,
		});
	});
});

function makeRoot ({context = null, status = null, settings = {}} = {}) {
	const board = {
		getHubCampaignContext: () => context,
		getHubCampaignStatus: () => status,
		fireBoardEvent: () => {},
		doSaveStateDebounced: () => {},
	};
	const root = new PartyTrackerRoot(board, null);
	root.setStateFrom({settings});
	return root;
}

function legacyContext (rules) {
	return {rulesVersion: {id: "legacy-1", version: 1, schemaVersion: 1, catalogVersion: 1, rules}};
}

function getRuleRow (model, settingKey) {
	return model.campaignRules.find(row => row.settingKey === settingKey);
}

// The Node test environment has no DOM, so these drive the settings-modal model the modal renders.
describe("Party Tracker campaign rules presentation", () => {
	it("reads a saved legacy `standard` exhaustion choice as the catalog 2014 system and shows it selected", () => {
		const root = makeRoot({settings: {et: true, exr: "standard"}});
		expect(root.getSettings().exhaustionRules).toBe("2014");
		const model = root._getSettingsModalModel();
		expect(model.title).toBe("Party Tracker Settings");
		expect(model.localControls.exhaustion.value).toBe("2014");
		expect(model.localControls.exhaustion.options.map(option => option.value)).toEqual(["thelemar", "2024", "2014"]);
		expect(model.localControls.exhaustion.options.find(option => option.value === model.localControls.exhaustion.value).label)
			.toBe("Standard (2014)");
		expect(model.localControls.isDisabled).toBe(false);
	});

	it("shows a campaign 2014 exhaustion system as Standard (2014) instead of matching no option", () => {
		const root = makeRoot({context: legacyContext({enableTgtt: true, exhaustionRules: "2014"})});
		expect(getRuleRow(root._getSettingsModalModel(), "exhaustionRules").effectiveLabel).toBe("Standard (2014)");
	});

	it("makes every governed control read-only for a schema-v1 overlay without a decision and explains effective values", () => {
		const root = makeRoot({
			context: legacyContext({enableTgtt: false, exhaustionRules: "thelemar", thelemar_jumping: true}),
			settings: {et: true, exr: "2024", tj: true},
		});
		const model = root._getSettingsModalModel();
		expect(model.title).toBe("Campaign Rules");
		expect(model.localControls).toBeNull();
		expect(model.campaignRules.map(row => row.settingKey)).toEqual([
			"enableTgtt", "exhaustionRules", "thelemar_carryWeight", "thelemar_encumbranceTiers",
			"thelemar_jumping", "thelemar_linguisticsBonus", "thelemar_criticalRolls",
		]);
		expect(getRuleRow(model, "thelemar_jumping")).toMatchObject({
			state: "inert",
			effectiveLabel: "Off",
			configuredLabel: "On",
		});
		expect(getRuleRow(model, "exhaustionRules").state).toBe("legacyUngated");
		expect(getRuleRow(model, "exhaustionRules").reason).toMatch(/Thelemar \(TGTT\) rules are off/);
		expect(getRuleRow(model, "exhaustionRules").configuredLabel).toBeNull();
		expect(root.getSettings()).toMatchObject({enableTgtt: false, exhaustionRules: "thelemar", thelemar_jumping: false});
		expect(root.getSaveableState().settings).toMatchObject({et: true, exr: "2024", tj: true});
	});

	it("fails closed and explicit when an installed campaign context has no usable rules overlay", () => {
		const root = makeRoot({
			context: {rulesVersion: {id: "rules-v2", version: 2, schemaVersion: 2, catalogVersion: 1, rules: {}}},
			settings: {et: true, exr: "2024"},
		});
		expect(root.getCampaignRulesState()).toBe("unavailable");
		expect(root.getCampaignRulesNotice()).toMatch(/Campaign rules unavailable/);
		const model = root._getSettingsModalModel();
		expect(model.title).toBe("Campaign Rules");
		expect(model.notice).toMatch(/Campaign rules unavailable/);
		expect(model.localControls.isDisabled).toBe(true);
		expect(model.campaignRules).toEqual([]);
	});

	it("treats a controller-reported rules failure as unavailable even after the context was cleared", () => {
		const root = makeRoot({status: {campaignId: "c", rules: "unavailable"}});
		expect(root.getCampaignRulesState()).toBe("unavailable");
		root.setHubCampaignStatus({campaignId: "c", rules: "applied"}, {isSkipRender: true});
		expect(root.getCampaignRulesState()).toBe("local");
		expect(root.getCampaignRulesNotice()).toBeNull();
	});
});
