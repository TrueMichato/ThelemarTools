/**
 * Hub-linked Party Tracker rows built from an ADR 0011 peer profile. The projection carries no
 * language list (it stays private), only the owner's derived `skills.linguistics.modifier` under
 * their existing sharing policy. The row must use that modifier rather than recomputing from an
 * empty language list, and must not fabricate a value when the owner shares no skills.
 */

import "../charactersheet/setup.js";
import {PartyTrackerImporter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-import.js";
import {PartyTrackerCharacter} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-character.js";
import {PartyTrackerCharacterSerializer} from "../../../js/dmscreen/partytracker/dmscreen-partytracker-serial.js";

const TGTT_ON = {enableTgtt: true, thelemar_linguisticsBonus: true};

const makeProfile = (skills) => ({
	identity: {name: "Ilsa"},
	classes: [{name: "Wizard", level: 5}],
	abilities: {wis: 14},
	...(skills ? {skills} : {}),
});

describe("mapPeerProfile: projected Linguistics modifier (L2)", () => {
	test("keeps the projected Linguistics modifier as the row's skill bonus", () => {
		const mapped = PartyTrackerImporter.mapPeerProfile(makeProfile({
			linguistics: {modifier: 7, rank: "proficient"},
			perception: {modifier: 2, rank: "none"},
		}));
		expect(mapped.overrides.skillBonuses.linguistics).toBe(7);
		expect(mapped.skillProficiencies.linguistics).toBe(1);
		// Only Linguistics is lifted in this lane; other skills still derive locally.
		expect(mapped.overrides.skillBonuses.perception).toBeUndefined();

		const pt = new PartyTrackerCharacter(mapped, TGTT_ON);
		expect(pt.getSkillBonus("linguistics")).toBe(7);
		expect(pt.getPassiveLinguistics()).toBe(17);
	});

	test("a projected modifier of 0 is still used (not treated as absent)", () => {
		const mapped = PartyTrackerImporter.mapPeerProfile(makeProfile({linguistics: {modifier: 0, rank: "none"}}));
		expect(mapped.overrides.skillBonuses.linguistics).toBe(0);
		expect(new PartyTrackerCharacter(mapped, TGTT_ON).getPassiveLinguistics()).toBe(10);
	});

	test("an owner who shares no skills shows Linguistics as not shared, never 10 + WIS", () => {
		const mapped = PartyTrackerImporter.mapPeerProfile(makeProfile(null));
		expect(mapped.linguisticsShared).toBe(false);
		expect(mapped.overrides.skillBonuses.linguistics).toBeUndefined();
		expect(new PartyTrackerCharacter(mapped, TGTT_ON).getPassiveLinguistics()).toBeNull();
	});

	test("a non-finite projected modifier is not trusted", () => {
		const mapped = PartyTrackerImporter.mapPeerProfile(makeProfile({linguistics: {modifier: "7", rank: "none"}}));
		expect(mapped.linguisticsShared).toBe(false);
		expect(new PartyTrackerCharacter(mapped, TGTT_ON).getPassiveLinguistics()).toBeNull();
	});

	test("manual and sheet-imported rows stay shared and derive locally", () => {
		const manual = PartyTrackerCharacterSerializer.getDefaultCharacter();
		expect(manual.linguisticsShared).toBe(true);
		manual.languages = ["Common", "Elvish"];
		expect(new PartyTrackerCharacter(manual, TGTT_ON).getPassiveLinguistics()).toBe(11);
	});

	test("the not-shared flag round-trips through serialize/deserialize; the default is omitted", () => {
		const mapped = PartyTrackerImporter.mapPeerProfile(makeProfile(null));
		const raw = PartyTrackerCharacterSerializer.serialize(mapped);
		expect(raw.lgs).toBe(false);
		expect(PartyTrackerCharacterSerializer.deserialize(raw).linguisticsShared).toBe(false);
		expect(PartyTrackerCharacterSerializer.serialize(PartyTrackerCharacterSerializer.getDefaultCharacter()).lgs).toBeUndefined();
	});
});
