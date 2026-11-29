import fs from "node:fs";
import vm from "node:vm";
import {jest} from "@jest/globals";

const source = fs.readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");
const campaignHtml = fs.readFileSync(new URL("../../../campaign.html", import.meta.url), "utf8");

function getSourceBetween (start, end) {
	const startIndex = source.indexOf(start);
	const endIndex = source.indexOf(end, startIndex);
	if (startIndex < 0 || endIndex < 0) throw new Error("Campaign rules form source boundaries are missing.");
	return source.slice(startIndex, endIndex);
}

const offSummary = {rules: [{id: "peer-targeting.enabled", title: "Peer targeting", value: "Off", supportLabel: "Enforced"}]};

function createRulesForm ({rulesVersion}) {
	const fields = new Map([
		["campaign-rule-tgtt", {checked: false}],
		["campaign-rule-exhaustion", {value: ""}],
		["campaign-rule-carry", {checked: false}],
		["campaign-rule-encumbrance-tiers", {checked: false}],
		["campaign-rule-jumping", {checked: false}],
		["campaign-rule-linguistics", {checked: false}],
		["campaign-rule-critical", {checked: false}],
		["campaign-rule-peer-targeting", {checked: true}],
	]);
	let submit;
	fields.set("campaign-rules-form", {
		addEventListener: (type, listener) => {
			if (type !== "submit") throw new Error("Unexpected campaign rules listener.");
			submit = listener;
		},
	});
	const contextNxt = {rulesVersion};
	const context = {
		document: {getElementById: id => fields.get(id)},
		context: {rulesVersion},
		renderError: jest.fn(),
		setFormStatus: jest.fn(),
		getFormFingerprint: () => "synthetic-rules",
		getErrorMessage: error => error.message,
		pRunFormMutation: ({fnMutate}) => fnMutate("synthetic-command"),
		api: {
			pCreateRulesVersion: jest.fn().mockResolvedValue({rulesVersion: {id: "rules-2"}}),
			pActivateRulesVersion: jest.fn().mockResolvedValue({}),
			pGetCampaignContext: jest.fn().mockResolvedValue(contextNxt),
		},
		campaignId: "synthetic-campaign",
		renderCampaignContext: jest.fn(),
		pRefreshContextBoundControls: jest.fn(),
	};
	// Execute the shipped populate block, summary reader, and submit listener rather than a duplicated copy.
	vm.runInNewContext(
		getSourceBetween("function isCampaignPeerTargetingOff (rulesVersion) {", "function renderCampaignPolicySummary (")
		+ getSourceBetween("\tconst activeRules = context.rulesVersion?.rules;", "\tconst rulesPolicyManagerPromise = isDm")
		+ getSourceBetween(
			"\tdocument.getElementById(\"campaign-rules-form\")?.addEventListener(\"submit\"",
			"\treturn {\n\t\tpRefreshTransferState",
		),
		context,
	);
	if (!submit) throw new Error("Campaign rules submit listener was not registered.");
	return {
		context,
		fields,
		submit: () => submit({preventDefault: jest.fn(), currentTarget: fields.get("campaign-rules-form")}),
	};
}

const legacyRules = {
	enableTgtt: true,
	exhaustionRules: "thelemar",
	thelemar_carryWeight: true,
	thelemar_encumbranceTiers: true,
	thelemar_jumping: true,
	thelemar_linguisticsBonus: true,
	thelemar_criticalRolls: true,
};

describe("Campaign legacy rules form peer-targeting switch", () => {
	it("renders an accessible switch whose copy states the On default", () => {
		expect(campaignHtml).toMatch(/<input id="campaign-rule-peer-targeting" name="peerTargeting" type="checkbox" checked aria-describedby="campaign-rule-peer-targeting-help">\s*Allow peer targeting \(on by default\)/);
		expect(campaignHtml).toContain("id=\"campaign-rule-peer-targeting-help\"");
	});

	it("shows a campaign without the setting as On and publishes the exact legacy seven-key rules", async () => {
		const fixture = createRulesForm({rulesVersion: {rules: legacyRules, policySummary: {rules: []}}});
		expect(fixture.fields.get("campaign-rule-peer-targeting").checked).toBe(true);

		await fixture.submit();

		expect(fixture.context.api.pCreateRulesVersion).toHaveBeenCalledWith({
			campaignId: "synthetic-campaign",
			rules: legacyRules,
			idempotencyKey: "synthetic-command",
		});
	});

	it("shows a DM Off value and publishes it as peerTargeting false", async () => {
		const fixture = createRulesForm({rulesVersion: {rules: legacyRules, policySummary: offSummary}});
		expect(fixture.fields.get("campaign-rule-peer-targeting").checked).toBe(false);

		await fixture.submit();

		expect(fixture.context.api.pCreateRulesVersion.mock.calls[0][0].rules).toEqual({...legacyRules, peerTargeting: false});
		expect(fixture.context.api.pActivateRulesVersion).toHaveBeenCalledWith({
			campaignId: "synthetic-campaign",
			versionId: "rules-2",
			idempotencyKey: "synthetic-command:activate",
		});
	});
});
