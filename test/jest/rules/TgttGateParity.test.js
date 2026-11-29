/**
 * D0-F4: one TGTT gate rule for every surface.
 *
 * The rule, stated once and asserted here against an INDEPENDENT expectation table (not re-derived
 * from the shared helper):
 *   - A missing TGTT master (`enableTgtt` undefined/null) counts as ON.
 *   - A missing sub-rule key takes its per-rule default from `TGTT_SUBRULE_MISSING_DEFAULTS`
 *     (`js/hub/hub-campaign-rules.js`): encumbrance tiers are opt-out (missing = on); carry, jumping,
 *     linguistics and critical rolls are opt-in (missing = off), which is what the Sheet — the
 *     authority the server projection runs — has always played.
 *   - A sub-rule is in effect only while the master is.
 *
 * Brute force: master missing/true/false × each of the five sub-keys missing/true/false (729 raw
 * settings objects), each read personally and beneath several campaign overlays, across the shared
 * helper and rules modules, the Character Sheet state and settings-modal model, and the Party
 * Tracker root, character and DC calculator. A source scan then guards against any surface
 * growing its own gate again.
 */

import "../charactersheet/setup.js";
import {jest} from "@jest/globals";
import {readFileSync, readdirSync, statSync} from "fs";
import {join, relative} from "path";
import {fileURLToPath} from "url";
import "../../../js/charactersheet/charactersheet-state.js";
import * as campaignRules from "../../../js/hub/hub-campaign-rules.js";
import {getCampaignSettingsOverlayFromRulesVersion} from "../../../js/hub/hub-campaign-rule-evaluator.js";
import {getSheetRuleSettingsModel} from "../../../js/charactersheet/charactersheet-settings-model.js";
import {computeJumpDistances} from "../../../js/rules/rules-jumping.js";
import {isLinguisticsRuleEffective} from "../../../js/rules/rules-linguistics.js";
import {isCriticalRollsRuleEffective} from "../../../js/rules/rules-critical-rolls.js";
import {getEffectiveExhaustionSystem} from "../../../js/rules/rules-exhaustion.js";
import {PartyTrackerCharacter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-character.js";
import {PartyTrackerDcCalc} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-dccalc.js";
import {PartyTrackerRoot} from "../../../js/dmscreen/partytracker/dmscreen-partytracker.js";

const CharacterSheetState = globalThis.CharacterSheetState;
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/* ----- Independent expectation table ----- */

const SUBRULE_KEYS = [
	"thelemar_carryWeight",
	"thelemar_encumbranceTiers",
	"thelemar_jumping",
	"thelemar_linguisticsBonus",
	"thelemar_criticalRolls",
];

// Written out by hand on purpose: this is the contract, not a copy of the implementation.
const EXPECTED_MISSING_DEFAULTS = {
	thelemar_carryWeight: false,
	thelemar_encumbranceTiers: true,
	thelemar_jumping: false,
	thelemar_linguisticsBonus: false,
	thelemar_criticalRolls: false,
};

const expectMaster = settings => (settings.enableTgtt == null ? true : !!settings.enableTgtt);
const expectConfigured = (settings, key) => (settings[key] == null ? EXPECTED_MISSING_DEFAULTS[key] : !!settings[key]);
const expectEffective = (settings, key) => expectMaster(settings) && expectConfigured(settings, key);

/* ----- Settings space ----- */

const TRI = [undefined, true, false];

function buildCombos () {
	const combos = [];
	const walk = (i, acc) => {
		if (i === SUBRULE_KEYS.length) {
			for (const master of TRI) {
				const settings = {exhaustionRules: "thelemar"};
				if (master !== undefined) settings.enableTgtt = master;
				for (const [key, value] of Object.entries(acc)) if (value !== undefined) settings[key] = value;
				combos.push(settings);
			}
			return;
		}
		for (const value of TRI) walk(i + 1, {...acc, [SUBRULE_KEYS[i]]: value});
	};
	walk(0, {});
	return combos;
}

const COMBOS = buildCombos();

const legacyVersion = (id, rules) => ({id, version: 1, schemaVersion: 1, catalogVersion: 1, rules});
const overlayRules = (enableTgtt, subValues) => ({enableTgtt, ...Object.fromEntries(SUBRULE_KEYS.map((key, i) => [key, subValues[i]]))});
const OVERLAYS = [
	{name: "catalog defaults", rulesVersion: legacyVersion("o-defaults", {})},
	{name: "master off, subs on", rulesVersion: legacyVersion("o-off", overlayRules(false, [true, true, true, true, true]))},
	{name: "master on, mixed subs", rulesVersion: legacyVersion("o-mixed", overlayRules(true, [true, false, true, false, true]))},
	{name: "master on, subs off", rulesVersion: legacyVersion("o-subs-off", overlayRules(true, [false, false, false, false, false]))},
].map(row => ({...row, overlay: getCampaignSettingsOverlayFromRulesVersion(row.rulesVersion)}));

const label = settings => JSON.stringify(settings);

/** Collect mismatches instead of failing on the first, so a red run reports how many cells disagree. */
function makeChecker () {
	const mismatches = [];
	const check = (surface, settings, actual, expected) => {
		if (!Object.is(actual, expected)) mismatches.push(`${surface} @ ${label(settings)}: got ${String(actual)}, expected ${String(expected)}`);
	};
	return {check, mismatches};
}

/* ----- Surface probes ----- */

const PT_DATA = {abilities: {str: 15, dex: 12, wis: 14}, classes: [{name: "Fighter", level: 5}], skillProficiencies: {athletics: 1}};

const expectCarry = settings => {
	const isThelemar = expectEffective(settings, "thelemar_carryWeight");
	return {
		rule: isThelemar ? "thelemar" : "standard",
		thresholdRuleId: isThelemar
			? (expectConfigured(settings, "thelemar_encumbranceTiers") ? "thelemar-proportional" : "capacity-only")
			: "phb-variant",
	};
};

const pickJump = r => ({longRunning: r.longRunning, longStanding: r.longStanding, highRunning: r.highRunning, highStanding: r.highStanding});

function probePtCharacter (check, settings, expectedFrom) {
	const pt = new PartyTrackerCharacter(structuredClone(PT_DATA), settings);
	const master = expectMaster(expectedFrom);

	const carry = pt.getCarryProfile();
	const expCarry = expectCarry(expectedFrom);
	check("PT carry rule", settings, carry.rule, expCarry.rule);
	check("PT carry tiers", settings, carry.thresholdRuleId, expCarry.thresholdRuleId);

	const isJump = expectEffective(expectedFrom, "thelemar_jumping");
	const expJump = pickJump(computeJumpDistances({
		isThelemar: isJump,
		strScore: 15,
		strMod: 2,
		athleticsMod: isJump ? pt.getSkillBonus("athletics") : 0,
	}));
	check("PT jump", settings, JSON.stringify(pickJump(pt.getJumpDistances())), JSON.stringify(expJump));

	check("PT linguistics", settings, isLinguisticsRuleEffective(pt.settings), expectEffective(expectedFrom, "thelemar_linguisticsBonus"));
	check("PT combat method DC", settings, pt.getCombatMethodDc() != null, master);
	check("PT stamina", settings, pt.getStaminaMax() > 0, master);
	check("PT exhaustion max", settings, pt.getMaxExhaustion(), master ? 10 : 6);

	const entities = new Map([["Probe", [{name: "Probe", source: "XPHB"}, {name: "Probe", source: "TGTT"}]]]);
	check("PT TGTT entity preference", settings, pt._getBestEntity(entities, "Probe").source, master ? "TGTT" : "XPHB");
}

/** Render the DC calculator with a capturing `ee` and report which TGTT options it offered. */
function probePtDcCalc (check, settings, expectedFrom) {
	const master = expectMaster(expectedFrom);
	const html = [];
	const originalEe = globalThis.ee;
	globalThis.ee = (strings, ...values) => {
		html.push(String.raw({raw: strings}, ...values.map(v => (typeof v === "string" ? v : ""))));
		const el = globalThis.e_({});
		el.empty = () => el;
		el.val = () => "";
		el.prop = () => false;
		return el;
	};
	try {
		const dc = new PartyTrackerDcCalc({getCharacters: () => [], getSettings: () => settings});
		dc.render(globalThis.e_({}));
	} finally {
		globalThis.ee = originalEe;
	}
	const all = html.join("\n");
	check("PT DC combat DC option", settings, all.includes(`value="combatDc"`), master);
	check("PT DC TGTT skills", settings, all.includes(`value="cooking"`), master);

	const gateCalc = new PartyTrackerDcCalc({
		getCharacters: () => [{name: "Probe", abilities: {dex: 10, wis: 10}, classes: [{name: "Fighter", level: 1}]}],
		getSettings: () => settings,
	});
	gateCalc._wrpResults = {empty () {}, append () {}};
	const spy = jest.spyOn(gateCalc, "_calcSuccessPercent");
	gateCalc._renderResults();
	const gates = new Set(spy.mock.calls.map(call => call[2]));
	spy.mockRestore();
	check("PT DC crit gate", settings, gates.size === 1 ? [...gates][0] : `ambiguous(${[...gates]})`, expectEffective(expectedFrom, "thelemar_criticalRolls"));
}

function probeSheet (check, state, settings, expectedFrom) {
	check("Sheet master", settings, typeof state.isTgttMasterEnabled === "function" ? state.isTgttMasterEnabled() : "missing method", expectMaster(expectedFrom));
	for (const key of SUBRULE_KEYS) check(`Sheet ${key}`, settings, state.isTgttSubruleEffective(key), expectEffective(expectedFrom, key));

	const carry = state.getCarryProfile();
	const expCarry = expectCarry(expectedFrom);
	check("Sheet carry rule", settings, carry.rule, expCarry.rule);
	check("Sheet carry tiers", settings, carry.thresholdRuleId, expCarry.thresholdRuleId);
	check("Sheet exhaustion max", settings, state.getMaxExhaustion(), expectMaster(expectedFrom) ? 10 : 6);

	const model = getSheetRuleSettingsModel({settings: state.getSettings(), managedSettingKeys: state.getCampaignManagedSettingKeys()});
	check("Sheet modal master", settings, model.controls.enableTgtt.value, expectMaster(expectedFrom));
	for (const key of SUBRULE_KEYS) check(`Sheet modal ${key}`, settings, model.controls[key].value, expectConfigured(expectedFrom, key));
}

/* ----- Tests ----- */

describe("D0-F4: the TGTT gate rule is stated once", () => {
	it("exports a frozen per-sub-rule missing-defaults table covering every gated key", () => {
		expect(campaignRules.TGTT_SUBRULE_MISSING_DEFAULTS).toEqual(EXPECTED_MISSING_DEFAULTS);
		expect(Object.isFrozen(campaignRules.TGTT_SUBRULE_MISSING_DEFAULTS)).toBe(true);
		expect(Object.keys(campaignRules.TGTT_SUBRULE_MISSING_DEFAULTS ?? {}).sort()).toEqual([...campaignRules.TGTT_SUBRULE_SETTING_KEYS].sort());
	});

	it("never confuses the gate default with the new-campaign default", () => {
		// New campaigns and new PT workspaces write every key explicitly; the gate default only
		// decides what a settings object that LACKS a key plays as.
		for (const key of SUBRULE_KEYS) expect(campaignRules.DEFAULT_CAMPAIGN_SETTINGS[key]).toBe(true);
	});
});

describe("D0-F4: shared helper and rules modules agree with the expectation table", () => {
	it("for all 729 raw settings objects", () => {
		const {check, mismatches} = makeChecker();
		const getConfigured = campaignRules.getTgttSubruleSetting;
		for (const settings of COMBOS) {
			check("helper master", settings, campaignRules.isTgttMasterEnabled(settings, {isMissingMasterOn: true}), expectMaster(settings));
			for (const key of SUBRULE_KEYS) {
				check(`helper configured ${key}`, settings, typeof getConfigured === "function" ? getConfigured(settings, key) : "missing helper", expectConfigured(settings, key));
				check(`helper effective ${key}`, settings, campaignRules.isTgttSubruleEffective(settings, key, {isMissingMasterOn: true}), expectEffective(settings, key));
			}
			check("rules linguistics", settings, isLinguisticsRuleEffective(settings), expectEffective(settings, "thelemar_linguisticsBonus"));
			check("rules critical rolls", settings, isCriticalRollsRuleEffective(settings), expectEffective(settings, "thelemar_criticalRolls"));
			check("rules exhaustion", settings, getEffectiveExhaustionSystem(settings), expectMaster(settings) ? "thelemar" : "2024");
		}
		expect(mismatches).toEqual([]);
	});
});

describe("D0-F4: Character Sheet agrees with the expectation table", () => {
	it("personal settings (raw, no load-time backfill)", () => {
		const {check, mismatches} = makeChecker();
		const state = new CharacterSheetState();
		for (const settings of COMBOS) {
			state._data.settings = {...settings};
			probeSheet(check, state, settings, settings);
		}
		expect(mismatches).toEqual([]);
	});

	it.each(OVERLAYS)("beneath the campaign overlay: $name", ({overlay}) => {
		const {check, mismatches} = makeChecker();
		const state = new CharacterSheetState();
		for (const settings of COMBOS) {
			state._data.settings = {...settings};
			state.setCampaignSettingsOverlay(overlay);
			probeSheet(check, state, settings, overlay);
			state.clearCampaignSettingsOverlay();
			check("Sheet overlay restore", settings, label(state._data.settings), label(settings));
		}
		expect(mismatches).toEqual([]);
	});
});

describe("D0-F4: Party Tracker agrees with the expectation table", () => {
	const makeRoot = rulesVersion => new PartyTrackerRoot({
		getHubCampaignContext: () => (rulesVersion ? {rulesVersion} : null),
		getHubCampaignStatus: () => null,
		fireBoardEvent: () => {},
	}, null);

	it("personal (local) settings held raw in memory", () => {
		const {check, mismatches} = makeChecker();
		for (const settings of COMBOS) {
			const root = makeRoot(null);
			root._localSettings = {...settings};
			root.setHubCampaignContext();
			const effective = root.getSettings();
			probePtCharacter(check, effective, settings);
			probePtDcCalc(check, effective, settings);

			const controls = root._getSettingsModalModel().localControls;
			check("PT modal master", settings, controls.enableTgtt, expectMaster(settings));
			for (const {key, checked} of controls.subrules) check(`PT modal ${key}`, settings, checked, expectConfigured(settings, key));
		}
		expect(mismatches).toEqual([]);
	});

	it.each(OVERLAYS)("beneath the campaign overlay: $name", ({rulesVersion, overlay}) => {
		const {check, mismatches} = makeChecker();
		for (const settings of COMBOS) {
			const root = makeRoot(rulesVersion);
			root._localSettings = {...settings};
			root.setHubCampaignContext();
			const effective = root.getSettings();
			probePtCharacter(check, effective, overlay);
			probePtDcCalc(check, effective, overlay);
		}
		expect(mismatches).toEqual([]);
	});
});

describe("D0-F4: no surface re-implements the TGTT gate", () => {
	// A property read of the master or a gated sub-rule key. String literals (labels, key lists),
	// writes, and reads of the settings-model `controls` (already the shared helper's output) are not.
	const READ_RE = /(?<![Cc]ontrols)(?:\?\.|\.)(enableTgtt|thelemar_(?:carryWeight|encumbranceTiers|jumping|linguisticsBonus|criticalRolls))\b(?!\s*=(?!=))/;

	// Files that may read the keys directly, each for a reason that is not a gate decision.
	const ALLOWED_FILES = {
		"js/hub/hub-campaign-rules.js": "the shared gate helper itself",
		"js/hub/hub-campaign-rule-evaluator.js": "builds the campaign overlay / evaluator output, which D0-F4 must not change",
		"js/hub/hub-page.js": "the DM's campaign-rules editor reflects the stored rules version (configuration, not a gate)",
		"js/dmscreen/partytracker/dmscreen-partytracker-serial.js": "workspace load/save defaults (et/tcw/... compression), not a gate",
	};

	// Individual lines that read a key without deciding whether a rule applies.
	const ALLOWED_LINES = [
		{file: "js/charactersheet/charactersheet-state.js", text: "if (s.enableTgtt === undefined || s.enableTgtt === null) {", reason: "load-time backfill of a missing master to true"},
	];

	const SCAN_ROOTS = ["js/charactersheet", "js/dmscreen", "js/hub", "js/rules", "server/src"];

	const listJs = dir => readdirSync(dir).flatMap(name => {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) return listJs(full);
		return name.endsWith(".js") || name.endsWith(".mjs") ? [full] : [];
	});

	it("routes every master / sub-rule read through the shared helper", () => {
		const offenders = [];
		for (const root of SCAN_ROOTS) {
			for (const full of listJs(join(REPO_ROOT, root))) {
				const file = relative(REPO_ROOT, full).split("\\").join("/");
				if (ALLOWED_FILES[file]) continue;
				readFileSync(full, "utf8").split("\n").forEach((line, ix) => {
					const trimmed = line.trim();
					if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return;
					if (!READ_RE.test(line)) return;
					if (ALLOWED_LINES.some(allowed => allowed.file === file && trimmed === allowed.text)) return;
					offenders.push(`${file}:${ix + 1}: ${trimmed}`);
				});
			}
		}
		expect(offenders).toEqual([]);
	});
});
