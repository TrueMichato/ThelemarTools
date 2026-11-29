import "./setup.js";
import "../../../js/charactersheet/charactersheet-state.js";
import {isTgttSubruleEffective} from "../../../js/hub/hub-campaign-rules.js";

const CharacterSheetState = globalThis.CharacterSheetState;

describe("campaign rules overlay", () => {
	it("changes effective settings without persisting campaign overrides", () => {
		const state = new CharacterSheetState();
		state.setSetting("exhaustionRules", "thelemar");
		state.setSetting("thelemar_jumping", true);
		state.setCampaignSettingsOverlay({
			exhaustionRules: "2024",
			thelemar_jumping: false,
		});

		expect(state.getSettings()).toEqual(expect.objectContaining({
			exhaustionRules: "2024",
			thelemar_jumping: false,
		}));
		expect(state.toJson().settings).toEqual(expect.objectContaining({
			exhaustionRules: "thelemar",
			thelemar_jumping: true,
		}));
	});

	it("restores the character settings when campaign context is cleared", () => {
		const state = new CharacterSheetState();
		state.setSetting("enableTgtt", true);
		state.setCampaignSettingsOverlay({enableTgtt: false});
		expect(state.setSetting("enableTgtt", true)).toBe(false);
		expect(state.getSettings().enableTgtt).toBe(false);

		state.clearCampaignSettingsOverlay();
		expect(state.getSettings().enableTgtt).toBe(true);
	});

	it("applies a fresh overlay after loading another character", () => {
		const state = new CharacterSheetState();
		state.setCampaignSettingsOverlay({exhaustionRules: "2024"});
		state.clearCampaignSettingsOverlay();
		state.loadFromJson({name: "Other", settings: {exhaustionRules: "2014"}});
		state.setCampaignSettingsOverlay({exhaustionRules: "thelemar"});

		expect(state.getSettings().exhaustionRules).toBe("thelemar");
		expect(state.toJson().settings.exhaustionRules).toBe("2014");
	});

	it("preserves and rebases the overlay when loadFromJson is called directly", () => {
		const state = new CharacterSheetState();
		state.setSetting("exhaustionRules", "2014");
		state.setCampaignSettingsOverlay({exhaustionRules: "2024"});
		state.loadFromJson({name: "Imported", settings: {exhaustionRules: "thelemar"}});
		expect(state.getSettings().exhaustionRules).toBe("2024");
		expect(state.toJson().settings.exhaustionRules).toBe("thelemar");
		expect(state.setExhaustionRules("2014")).toBe(false);
		expect(state.getSettings().exhaustionRules).toBe("2024");
	});

	// The Hub's governed character-write fence (ADR 0015, D0-F9) checks the rules identity only, not the
	// level's range: these are the writes a range check would wrongly reject or permanently strand.
	it("clamps new exhaustion to the campaign cap but keeps decrementing a grandfathered over-cap level", () => {
		const state = new CharacterSheetState();
		state.loadFromJson({name: "Weary", settings: {exhaustionRules: "thelemar"}, exhaustion: 8});
		state.setCampaignSettingsOverlay({exhaustionRules: "2024"});
		expect(state.getMaxExhaustion()).toBe(6);

		state.removeExhaustion();
		expect(state.toJson()).toEqual(expect.objectContaining({exhaustion: 7, settings: expect.objectContaining({exhaustionRules: "thelemar"})}));

		state.setExhaustion(9);
		expect(state.getExhaustion()).toBe(6);
		state.addExhaustion();
		expect(state.toJson().exhaustion).toBe(6);
	});
});

describe("Sheet Thelemar (TGTT) subrule gates", () => {
	// Every value the Sheet has ever stored for the master, plus non-boolean falsy values that no
	// writer produces. The shared helper reads those as off, like the Sheet's truthy master checks.
	const MASTER_VALUES = [true, false, undefined, null, 0, ""];
	const SUBRULE_VALUES = [true, false, undefined];
	const GATED_KEYS = ["thelemar_carryWeight", "thelemar_jumping", "thelemar_linguisticsBonus", "thelemar_criticalRolls"];

	const getSettings = (master, key, value) => {
		const settings = {exhaustionRules: "2024"};
		if (master !== undefined) settings.enableTgtt = master;
		if (value !== undefined) settings[key] = value;
		return settings;
	};

	it("decides each subrule with the shared helper, a missing master meaning on", () => {
		const state = new CharacterSheetState();
		for (const key of GATED_KEYS) {
			for (const master of MASTER_VALUES) {
				for (const value of SUBRULE_VALUES) {
					const settings = getSettings(master, key, value);
					state._data.settings = settings;
					expect({key, master, value, isEffective: state.isTgttSubruleEffective(key)})
						.toEqual({key, master, value, isEffective: isTgttSubruleEffective(settings, key, {isMissingMasterOn: true})});
				}
			}
		}
	});

	it("keeps the boolean and missing-key behaviour the Sheet always had", () => {
		const state = new CharacterSheetState();
		for (const key of GATED_KEYS) {
			for (const master of [true, false, undefined, null]) {
				for (const value of SUBRULE_VALUES) {
					state._data.settings = getSettings(master, key, value);
					const legacy = !!(master !== false && value);
					expect({key, master, value, isEffective: state.isTgttSubruleEffective(key)})
						.toEqual({key, master, value, isEffective: legacy});
				}
			}
		}
	});

	it("applies the gate to the Linguistics bonus and carry rule", () => {
		const state = new CharacterSheetState();
		state._data.languages = ["Common", "Elvish", "Dwarvish"];

		state._data.settings = {enableTgtt: true, thelemar_linguisticsBonus: true, thelemar_carryWeight: true};
		expect(state._getSkillFeatureBonus("linguistics")).toBe(2);
		expect(state.getCarryProfile().rule).toBe("thelemar");

		state._data.settings = {enableTgtt: 0, thelemar_linguisticsBonus: true, thelemar_carryWeight: true};
		expect(state._getSkillFeatureBonus("linguistics")).toBe(0);
		expect(state.getCarryProfile().rule).toBe("standard");

		state._data.settings = {thelemar_linguisticsBonus: true, thelemar_carryWeight: true};
		expect(state._getSkillFeatureBonus("linguistics")).toBe(2);
		expect(state.getCarryProfile().rule).toBe("thelemar");
	});

	it("keeps encumbrance tiers opt-out: a missing key is on while Thelemar carry applies", () => {
		const state = new CharacterSheetState();
		state._data.settings = {enableTgtt: true, thelemar_carryWeight: true};
		expect(state.isTgttSubruleEffective("thelemar_encumbranceTiers")).toBe(true);
		state._data.settings = {enableTgtt: true, thelemar_encumbranceTiers: false};
		expect(state.isTgttSubruleEffective("thelemar_encumbranceTiers")).toBe(false);
		state._data.settings = {enableTgtt: false};
		expect(state.isTgttSubruleEffective("thelemar_encumbranceTiers")).toBe(false);
	});

	it("follows a campaign overlay that forces subrules off with the master", () => {
		const state = new CharacterSheetState();
		state.setSetting("thelemar_jumping", true);
		state.setCampaignSettingsOverlay({enableTgtt: false, thelemar_jumping: false, thelemar_criticalRolls: false});
		expect(state.isTgttSubruleEffective("thelemar_jumping")).toBe(false);
		state.clearCampaignSettingsOverlay();
		expect(state.isTgttSubruleEffective("thelemar_jumping")).toBe(true);
	});
});
