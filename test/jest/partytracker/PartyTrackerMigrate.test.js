/**
 * Party Tracker migration helpers (js/partytracker/partytracker-migrate.js): find the Party Tracker
 * panels in a DM Screen save — every slot, tabs, exiled panels, legacy slot-less saves — and group them
 * into distinct parties for the chooser.
 */

import {
	extractLegacyPartyPanels,
	groupLegacyParties,
	findLegacyParties,
	defaultChooseParty,
} from "../../../js/partytracker/partytracker-migrate.js";

const PT = 22;
const charA = () => ({id: "a", n: "Aria", ab: {dex: 16}});
const charB = () => ({id: "b", n: "Bram"});
const charC = () => ({id: "c", n: "Cole"});
const ptPanel = (characters, {title = "Party Tracker", settings = {et: false, exr: "2024"}} = {}) => ({t: PT, r: title, s: {settings, characters}});
const otherPanel = () => ({t: 1, r: "Initiative", s: {}});

/** Two slots: slot 1 holds Aria+Bram twice (board and a tab), slot 2 holds Cole (exiled), plus an empty PT. */
const multiSave = () => ({
	sla: "1",
	sls: {
		1: {n: "Campaign", ps: [otherPanel(), ptPanel([charA(), charB()]), {t: 1, a: [otherPanel(), ptPanel([charA(), charB()], {title: "Main party"})]}], ex: []},
		2: {n: "", ps: [ptPanel([])], ex: [ptPanel([charC()], {settings: {et: true, exr: "thelemar"}})]},
	},
});

describe("extractLegacyPartyPanels", () => {
	test("walks every slot, tabs and exiled panels; skips other panel types", () => {
		const panels = extractLegacyPartyPanels(multiSave());
		expect(panels.map(p => p.sourcePath)).toEqual(["sls/1/ps/1", "sls/1/ps/2/a/1", "sls/2/ps/0", "sls/2/ex/0"]);
		expect(panels[1]).toMatchObject({slotLabel: "Campaign", exiled: false, title: "Main party", where: "Campaign · panel 3 (tab 2)"});
		expect(panels[0].title).toBeNull();
		expect(panels[3]).toMatchObject({exiled: true, slotLabel: "Save slot 2", settings: {et: true, exr: "thelemar"}});
		expect(panels[3].characters).toEqual([charC()]);
	});

	test("legacy slot-less saves, JSON text, and junk", () => {
		const legacy = {ps: [ptPanel([charA()])], ex: [ptPanel([charB()])]};
		expect(extractLegacyPartyPanels(legacy).map(p => p.sourcePath)).toEqual(["ps/0", "ex/0"]);
		expect(extractLegacyPartyPanels(JSON.stringify(legacy))).toHaveLength(2);
		for (const junk of [null, undefined, "", "{bad", 7, [], {sls: {1: null}}]) expect(extractLegacyPartyPanels(junk)).toEqual([]);
	});
});

describe("groupLegacyParties", () => {
	test("identical parties collapse into one candidate; empty panels are dropped", () => {
		const cands = findLegacyParties(multiSave());
		expect(cands).toHaveLength(2);
		expect(cands[0]).toMatchObject({id: "party-1", names: ["Aria", "Bram"], count: 2});
		expect(cands[0].panels).toHaveLength(2);
		expect(cands[0].label).toBe("Aria, Bram (2) — Campaign · panel 2 (+1 more)");
		expect(cands[1]).toMatchObject({id: "party-2", names: ["Cole"], count: 1, settings: {et: true, exr: "thelemar"}});
	});

	test("a renamed panel shows its title in the label", () => {
		const [c] = groupLegacyParties(extractLegacyPartyPanels({ps: [ptPanel([charA()], {title: "Heroes"})]}));
		expect(c.label).toBe("Aria (1) — “Heroes”, Board · panel 1");
	});

	test("the save is never modified", () => {
		const save = multiSave();
		const before = JSON.stringify(save);
		findLegacyParties(save);
		expect(JSON.stringify(save)).toBe(before);
	});
});

describe("defaultChooseParty", () => {
	test("largest party wins; earliest on a tie", async () => {
		const cands = findLegacyParties(multiSave());
		expect((await defaultChooseParty(cands)).id).toBe("party-1");
		const tie = findLegacyParties({ps: [ptPanel([charA()]), ptPanel([charB()])]});
		expect((await defaultChooseParty(tie)).id).toBe("party-1");
		const bigger = findLegacyParties({ps: [ptPanel([charA()]), ptPanel([charB(), charC()])]});
		expect((await defaultChooseParty(bigger)).id).toBe("party-2");
	});
});
