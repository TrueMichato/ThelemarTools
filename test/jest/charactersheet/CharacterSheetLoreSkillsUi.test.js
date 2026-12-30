/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import "./setup.js";

globalThis.e_ = ({outer}) => {
	const template = document.createElement("template");
	template.innerHTML = outer;
	return template.content.firstElementChild;
};

const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");
const {CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js");

function makePage () {
	document.body.innerHTML = "<div id=\"charsheet-skills\"></div>";
	const page = Object.create(CharacterSheetPage.prototype);
	page._state = new CharacterSheetState();
	page._state.setExhaustionRules("2024");
	page._state.addLoreSkill("Heraldry", 2);
	page._saveCurrentCharacter = jest.fn();
	for (const method of ["_renderExhaustion", "_renderCombatStats", "_renderSavingThrows", "_renderAbilities", "_renderAbilitiesDetailed", "_renderAttacks"]) {
		page[method] = jest.fn();
	}
	page.getSkillsList = () => page._state.getLoreSkills();
	page._renderSkills();
	return page;
}

function modifier () {
	return document.querySelector(".charsheet__lore-skill-mod");
}

describe("Lore skill presentation through real Page and State", () => {
	test.each([
		[0, "+4", null],
		[3, "+4(+7)", "positive"],
		[-4, "+4(+0)", "negative"],
		[-6, "+4(-2)", "negative"],
	])("skill modifier %s preserves the intrinsic bonus", (delta, text, direction) => {
		const page = makePage();
		page._state.setCustomModifier("skill:heraldry", delta);
		page._renderSkills();
		expect(modifier().textContent).toBe(text);
		const effective = modifier().querySelector(".charsheet__mod-effective");
		if (!direction) expect(effective).toBeNull();
		else {
			expect(effective.classList.contains(`charsheet__mod-effective--${direction}`)).toBe(true);
			expect(effective.title).toContain(`Total: ${delta + 4 >= 0 ? "+" : ""}${delta + 4}`);
		}
	});

	test.each([["2024", "+4(+2)"], ["thelemar", "+4(+3)"], ["2014", "+4"]])("actual exhaustion callbacks update %s Lore", (rules, expected) => {
		const page = makePage();
		page._state.setExhaustionRules(rules);
		page._addExhaustion();
		expect(modifier().textContent).toBe(expected);
		expect(page._state.getSkillMod("heraldry")).toBe(4);
		page._removeExhaustion();
		expect(modifier().textContent).toBe("+4");
	});

	test("passive uses condition advantage/disadvantage and passive modifiers without applying flat exhaustion", () => {
		const page = makePage();
		page._state.setExhaustion(1);
		page._state.addCondition({name: "Poisoned", source: "PHB"});
		page._renderSkills();
		expect(document.querySelector(".charsheet__lore-skill-passive").textContent).toBe("9");
		page._state.removeCondition({name: "Poisoned", source: "PHB"});
		page._state.addNamedModifier({name: "Lore awareness", type: "passive:heraldry", value: 3, source: "custom"});
		page._renderSkills();
		expect(document.querySelector(".charsheet__lore-skill-passive").textContent).toBe("17");
		expect(modifier().textContent).toBe("+4(+2)");
	});

	test("actual row click rolls the effective bonus once", async () => {
		const page = makePage();
		page._state.setExhaustion(1);
		page._state.setCustomModifier("skill:heraldry", 3);
		page._renderSkills();
		page._rollD20 = () => ({roll: 10, mode: "normal", thelemar_critBonus: 0});
		page._pMaybeApplyRedCant = async ({effectiveRoll}) => ({effectiveRoll});
		page._pMaybeApplyFortuneIntervention = async ({effectiveRoll}) => ({effectiveRoll});
		page._pRollTriggeredFeatDie = async () => null;
		page._pMaybeApplyEfaFlashOfGenius = async () => null;
		page._pMaybeApplyTacticalMind = async () => null;
		page.pAnimateD20 = async () => {};
		page._showDiceResult = jest.fn();
		const roll = jest.spyOn(page, "_rollSkillCheck");
		document.querySelector(".charsheet__lore-skill-row").click();
		await roll.mock.results[0].value;
		expect(modifier().textContent).toBe("+4(+5)");
		expect(page._showDiceResult.mock.calls[0][1]).toBe(15);
	});
});
