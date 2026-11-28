/**
 * Campaign gate for player-authored custom items and backgrounds on the Character Sheet.
 *
 * The campaign content policy exempts only custom ITEMS and BACKGROUNDS (`_isCustom === true`, source "Custom").
 * The server passes those kinds explicitly; the sheet's custom-item and custom-background creators must do the
 * same, because the entities they build carry no `__prop` and would otherwise be inferred as generic "content"
 * (unknown source/edition) and blocked even though the server admits them.
 *
 * These tests drive the REAL CharacterSheetPage gate through the real inventory and builder call sites.
 */

import "./setup.js";
import {jest} from "@jest/globals";

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const CATALOG = Object.freeze({sources: ["PHB", "XPHB"], species: ["Human|PHB"], sourceEditions: {PHB: "2014", XPHB: "2024"}});
const OPEN_POLICY = Object.freeze({version: 1, sources: [], species: [], editions: ["2014", "2024"]});
const XPHB_ONLY_POLICY = Object.freeze({version: 1, sources: ["XPHB"], species: [], editions: ["2024"]});

let CharacterSheetPage;
let CharacterSheetState;
let CharacterSheetInventory;
let CharacterSheetBuilder;
let previousWindow;
let previousDocument;
let previousToast;

beforeAll(async () => {
	previousWindow = globalThis.window;
	previousDocument = globalThis.document;
	globalThis.window = {addEventListener: () => {}, location: {search: ""}};
	if (typeof globalThis.document === "undefined") {
		globalThis.document = {
			addEventListener () {},
			getElementById () { return null; },
			querySelector () { return null; },
			querySelectorAll () { return []; },
		};
	}
	if (typeof globalThis.Parser?.dmgTypeToFull !== "function") {
		globalThis.Parser = globalThis.Parser || {};
		globalThis.Parser.dmgTypeToFull = c => ({S: "slashing", P: "piercing", B: "bludgeoning"}[c] || c);
	}
	if (typeof globalThis.CharacterSheetUpgrades === "undefined") {
		globalThis.CharacterSheetUpgrades = {
			isWeapon: () => false,
			isArmor: () => false,
			isShield: () => false,
			getUpgradeEffects: () => ({tags: [], notes: []}),
			getGemstoneSummary: () => "",
		};
	}
	await import("../../../js/charactersheet/charactersheet-state.js");
	await import("../../../js/charactersheet/charactersheet-inventory.js");
	await import("../../../js/charactersheet/charactersheet-class-utils.js");
	await import("../../../js/charactersheet/charactersheet-builder.js");
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
	({CharacterSheetState, CharacterSheetInventory, CharacterSheetBuilder} = globalThis);
});

beforeEach(() => {
	previousToast = globalThis.JqueryUtil.doToast;
	globalThis.JqueryUtil.doToast = jest.fn();
});

afterEach(() => { globalThis.JqueryUtil.doToast = previousToast; });

afterAll(() => {
	globalThis.window = previousWindow;
	globalThis.document = previousDocument;
});

function makeCampaignPage (contentPolicy) {
	const page = new CharacterSheetPage({characterRepository: {}});
	page._isHubCharacter = true;
	page._hubCampaignId = CAMPAIGN_ID;
	page._hubContext = {
		campaignId: CAMPAIGN_ID,
		membership: {role: "player"},
		rulesVersion: {id: "rules-1", contentPolicy},
		brewBundle: {contentHash: "brew-hash-1"},
		contentCatalog: CATALOG,
	};
	page.saveCharacter = jest.fn();
	page.renderCharacter = jest.fn();
	return page;
}

function makeInventory (page) {
	const state = new CharacterSheetState();
	state.addClass({name: "Fighter", source: "PHB", level: 1});
	page._state = state;
	page.getState = () => state;
	const inv = new CharacterSheetInventory(page);
	inv._page = page;
	inv.setItems([]);
	return {inv, state};
}

function makeBuilder (page) {
	const builder = Object.create(CharacterSheetBuilder.prototype);
	builder._page = page;
	builder._customBackgroundData = {name: "Hedge Witch", skills: ["Arcana", "Nature"], tools: [], languages: [], feature: ""};
	return builder;
}

describe("campaign gate for player-authored custom items", () => {
	it.each([
		["an open policy", OPEN_POLICY],
		["a policy that disallows every catalog book but XPHB", XPHB_ONLY_POLICY],
	])("creates a custom item under %s", (_label, policy) => {
		const page = makeCampaignPage(policy);
		const {inv, state} = makeInventory(page);

		inv._saveCustomItem("Grandma's Locket", 1, 0, {type: "gear"});

		expect(state.getItems().map(it => [it.name, it.source, it._isCustom])).toEqual([["Grandma's Locket", "Custom", true]]);
		expect(page.saveCharacter).toHaveBeenCalledTimes(1);
		expect(globalThis.JqueryUtil.doToast).not.toHaveBeenCalled();
		expect(page.isCampaignContentMutationAllowed({after: inv._buildCustomItem("Grandma's Locket", 1, 0, {type: "gear"}), kind: "item"})).toBe(true);
	});

	it("renames an existing custom item", () => {
		const page = makeCampaignPage(XPHB_ONLY_POLICY);
		const {inv, state} = makeInventory(page);
		inv._saveCustomItem("Locket", 1, 0, {type: "gear"});
		const id = state.getItems()[0].id;

		expect(inv._saveCustomItem("Silver Locket", 1, 0, {type: "gear"}, id)).toBe(id);
		expect(state.getItems().map(it => [it.name, it.source])).toEqual([["Silver Locket", "Custom"]]);
		expect(globalThis.JqueryUtil.doToast).not.toHaveBeenCalled();
	});

	it("still blocks a custom-flagged item that claims a book the campaign disallows", () => {
		const page = makeCampaignPage(XPHB_ONLY_POLICY);
		const {inv, state} = makeInventory(page);
		state.addItem({name: "Longsword", source: "PHB", type: "weapon"});
		const id = state.getItems()[0].id;
		const before = structuredClone(state.getItems()[0]);

		expect(inv._saveCustomItem("Renamed Longsword", 1, 3, {type: "gear"}, id)).toBeUndefined();
		expect(state.getItems()[0]).toEqual(before);
		expect(page.isCampaignContentMutationAllowed({after: {name: "Shiv", source: "PHB", _isCustom: true}, kind: "item"})).toBe(false);
		expect(page.isCampaignContentEntityAllowed({name: "Shiv", source: "PHB", _isCustom: true}, {kind: "item"})).toBe(false);
		expect(globalThis.JqueryUtil.doToast).toHaveBeenCalledTimes(1);
	});

	it("keeps gating custom content of kinds the policy does not exempt", () => {
		const page = makeCampaignPage(OPEN_POLICY);
		const customSpell = {name: "Hex of Knitting", source: "Custom", _isCustom: true, level: 1};

		expect(page.isCampaignContentEntityAllowed(customSpell, {kind: "spell"})).toBe(false);
		expect(page.isCampaignContentMutationAllowed({after: customSpell, kind: "spell"})).toBe(false);
		expect(page.isCampaignContentEntityAllowed({...customSpell, __prop: "spell"})).toBe(false);
		// Without an explicit kind the sheet still infers generic content, which is never exempt.
		expect(page.isCampaignContentEntityAllowed({name: "Locket", source: "Custom", _isCustom: true})).toBe(false);
	});
});

describe("campaign gate for player-authored custom backgrounds", () => {
	it.each([
		["an open policy", OPEN_POLICY],
		["a policy that disallows every catalog book but XPHB", XPHB_ONLY_POLICY],
	])("admits a custom background under %s", (_label, policy) => {
		const builder = makeBuilder(makeCampaignPage(policy));
		const background = builder._buildCustomBackground();

		expect([background.source, background._isCustom]).toEqual(["Custom", true]);
		expect(builder._isCampaignCustomBackgroundAllowed(background)).toBe(true);
	});

	it("still blocks a custom-flagged background that claims a disallowed book", () => {
		const builder = makeBuilder(makeCampaignPage(XPHB_ONLY_POLICY));
		const background = {...builder._buildCustomBackground(), source: "PHB"};

		expect(builder._isCampaignCustomBackgroundAllowed(background)).toBe(false);
	});
});
