import {createHubInventoryWorkspace} from "../../../js/hub/hub-inventory-workspace.js";

const makeElement = (tag = "div") => {
	const element = {
		tagName: tag.toUpperCase(),
		children: [],
		hidden: false,
		textContent: "",
		attributes: {},
		listeners: {},
		value: "",
		classList: {toggle: () => {}},
		append (...nodes) { element.children.push(...nodes); },
		replaceChildren (...nodes) { element.children = [...nodes]; },
		setAttribute (name, value) { element.attributes[name] = value; },
		getAttribute (name) { return element.attributes[name] ?? null; },
		addEventListener (type, fn) { element.listeners[type] = fn; },
		contains: () => false,
		querySelectorAll: () => [],
		focus: () => {},
	};
	return element;
};

const getWorkspace = ({role, fnIsSelfServiceWithdrawEnabled}) => {
	const parts = Object.fromEntries(["status", "retry", "actions", "guidance", "items", "empty", "currency", "weight", "activity", "activity-empty"]
		.map(name => [name, makeElement()]));
	const search = makeElement("input");
	const root = {
		querySelector: selector => selector === "#campaign-inventory-search"
			? search
			: parts[/^\[data-inventory-(.+)]$/.exec(selector)?.[1]] || null,
		setAttribute: () => {},
	};
	const documentRef = {createElement: makeElement, activeElement: null, body: {}};
	const workspace = createHubInventoryWorkspace({
		root,
		campaign: {id: "c1", role, status: "active"},
		accountId: "a1",
		documentRef,
		fnIsSelfServiceWithdrawEnabled,
	});
	return {workspace, guidance: parts.guidance};
};

describe("Hub inventory workspace withdrawal guidance (ADR 0021)", () => {
	it("keeps approval-required guidance unless the installed policy enables self-service withdrawals", () => {
		let isEnabled = false;
		const {workspace, guidance} = getWorkspace({role: "player", fnIsSelfServiceWithdrawEnabled: () => isEnabled});
		workspace.replace({partyInventory: {inventory: [], currency: {}}, characters: [{id: "ch1", ownerAccountId: "a1", name: "Ada"}]});
		expect(guidance.textContent).toContain("A DM must approve stash requests");
		expect(guidance.textContent).not.toMatch(/withdraw/i);

		isEnabled = true;
		workspace.onCampaignPolicyChanged();
		expect(guidance.textContent).toContain("This campaign allows self-service withdrawals");
		expect(guidance.textContent).toContain("Requests still need DM approval");

		isEnabled = false;
		workspace.onCampaignPolicyChanged();
		expect(guidance.textContent).not.toMatch(/withdraw/i);
	});

	it("tells the DM that players may withdraw directly and the table sees each withdrawal", () => {
		const {workspace, guidance} = getWorkspace({role: "dm", fnIsSelfServiceWithdrawEnabled: () => true});
		workspace.replace({partyInventory: {inventory: [], currency: {}}, characters: []});
		expect(guidance.textContent).toContain("Players may withdraw from the party stash directly");
	});

	it("does not advertise withdrawals to spectators even when the policy enables them", () => {
		const {workspace, guidance} = getWorkspace({role: "spectator", fnIsSelfServiceWithdrawEnabled: () => true});
		workspace.replace({partyInventory: {inventory: [], currency: {}}, characters: []});
		expect(guidance.textContent).toContain("Read-only shared supplies");
		expect(guidance.textContent).not.toMatch(/withdraw/i);
	});
});
