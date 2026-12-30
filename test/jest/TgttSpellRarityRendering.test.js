/** @jest-environment jsdom */
import fs from "node:fs";
import vm from "node:vm";
window.matchMedia = () => ({matches: false, addEventListener () {}});
for (const file of ["parser", "utils", "utils-ui", "render", "utils-brew", "utils-config", "tgtt-filter"]) {
	await import(`../../js/${file}.js`);
}

// Classic scripts expose lexical SettingsUtil to the site's module renderer.
const scriptGlobals = vm.createContext({...globalThis});
vm.runInContext(fs.readFileSync("js/utils-ui.js", "utf8"), scriptGlobals);
globalThis.SettingsUtil = vm.runInContext("SettingsUtil", scriptGlobals);
const {RenderSpells} = await import("../../js/render-spells.js");
const brew = JSON.parse(fs.readFileSync("homebrew/TravelersGuidetoThelemar.json", "utf8"));
const full = name => brew.spell.find(spell => spell.name === name && spell.source === "TGTT");
const header = (spell, style) => {
	const html = (style === "classic" ? RenderSpells._RENDER_CLASSIC : RenderSpells._RENDER_ONE)
		._getCommonHtmlParts_levelSchoolRitual({ent: spell});
	const holder = document.createElement("table");
	holder.innerHTML = html;
	return holder;
};

describe.each(["classic", "one"])("Native %s spell header", style => {
	it.each([
		["Amanuensis", "rare", "legal", false],
		["Rumor", "rare", "illegal-ii", false],
		["Detect Magic", "common", "legal", true],
		["Identify", "common", "legal", true],
	])("renders exact rarity and legality for actual %s", (name, rarity, legality, ritual) => {
		const spell = full(name);
		const before = JSON.stringify(spell);
		const rendered = header(spell, style);
		expect(rendered.querySelector("[data-vet-hash=\"spell%20availability_tgtt\"]").textContent).toBe(rarity);
		expect(rendered.querySelector("[data-vet-hash=\"legal%20status%20of%20magic_tgtt\"]").textContent).toBe(legality);
		if (ritual && style === "classic") expect(rendered.querySelector("i").textContent.toLowerCase()).toContain("ritual");
		expect(JSON.stringify(spell)).toBe(before);
	});

	it("agrees with the actual native list tag consumer for Rumor", () => {
		const spell = full("Rumor");
		document.body.innerHTML = `<a class="ve-lst__row-border"><span class="ve-bold">Rumor</span><span class="ve-source__TGTT">TGTT</span></a>`;
		globalThis.dbg_page = {_dataList: [spell]};
		const filter = new TgttFilter();
		filter._isSpellsPage = () => true;
		filter._tagListItems();
		const row = document.querySelector("a");
		expect(row.dataset.tgttRarity).toBe("rare");
		expect(row.dataset.tgttLegality).toBe("illegal-ii");
		expect(header(spell, style).querySelector("[data-vet-hash=\"spell%20availability_tgtt\"]").textContent).toBe(row.dataset.tgttRarity);
	});
});
