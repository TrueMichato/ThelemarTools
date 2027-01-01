/** @jest-environment jsdom */
/**
 * The material picker's rows: every choice must tell the player what the material is
 * before they commit, not only the one they have already expanded.
 */
import {jest} from "@jest/globals";
import {readFileSync} from "node:fs";
import "./setup.js";

window.matchMedia = () => ({matches: false, addEventListener () {}, removeEventListener () {}});
Element.prototype.scrollIntoView = () => {};
await import("../../../js/parser.js");
await import("../../../js/utils.js");
await import("../../../js/utils-config.js");
await import("../../../js/render.js");
JqueryUtil.initEnhancements();
globalThis.e_ = ({tag = "div", clazz, txt, outer, ...attributes} = {}) => {
	if (outer) {
		const template = document.createElement("template");
		template.innerHTML = outer;
		return template.content.firstElementChild;
	}
	const element = document.createElement(tag);
	if (clazz) element.className = clazz;
	if (txt != null) element.textContent = txt;
	for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
	return element;
};
globalThis.ee = (parts, ...args) => globalThis.e_({
	outer: parts.reduce((html, part, index) => `${html}${part}${args[index] ?? ""}`, ""),
});
await import("../../../js/charactersheet/charactersheet-materials.js");
const {CharacterSheetState: State} = await import("../../../js/charactersheet/charactersheet-state.js");
const CharacterSheetMaterials = globalThis.CharacterSheetMaterials;
const materials = JSON.parse(readFileSync(new URL("../../../homebrew/TravelersGuidetoThelemar.json", import.meta.url))).itemMaterial;

async function openPicker () {
	const state = new State();
	state.setItemMaterialCatalog(materials);
	state.addItem({name: "Shield", type: "S", ac: 2, weight: 6, value: 1000, quantity: 1});
	const itemId = state.getItems().at(-1).id;
	const mod = new CharacterSheetMaterials({getState: () => state, getItemMaterials: () => materials, renderCharacter: () => {}, saveCharacter: () => {}});
	const inner = document.createElement("div");
	document.body.append(inner);
	jest.spyOn(globalThis.CharacterSheetModal, "pGetShow").mockResolvedValue({eleModalInner: inner, doClose: jest.fn()});
	await mod.showMaterialPickerModal(itemId);
	return {inner, mod, itemId};
}

afterEach(() => {
	jest.restoreAllMocks();
	document.body.innerHTML = "";
});

test("every row previews its description and offers a hover outside its button", async () => {
	const {inner} = await openPicker();
	const rows = [...inner.querySelectorAll(".charsheet__material-option")];
	expect(rows.length).toBeGreaterThan(20);
	for (const row of rows) {
		const name = row.querySelector(".charsheet__material-option-name").textContent.trim();
		const material = materials.find(it => it.name === name);
		expect(material).toBeTruthy();

		const btn = row.querySelector(".charsheet__material-option-btn");
		expect(btn.querySelector(".charsheet__material-option-desc").textContent)
			.toBe(CharacterSheetMaterials.getMaterialDescription(material));
		expect(btn.querySelector(`[data-vet-hash="${UrlUtil.URL_TO_HASH_BUILDER.itemMaterial(material)}"]`)).toBeNull();

		const hover = row.querySelector(".charsheet__material-option-info [data-vet-page]");
		expect(hover.getAttribute("data-vet-page")).toBe(UrlUtil.PG_CRAFTING);
		expect(hover.getAttribute("data-vet-hash")).toBe(UrlUtil.URL_TO_HASH_BUILDER.itemMaterial(material));
		expect(btn.contains(hover)).toBe(false);
	}
	expect(rows.map(row => row.querySelector(".charsheet__material-option-name").textContent.trim())).toContain("Stormquiver");
});

test("using a row's hover never expands or selects that row", async () => {
	const {inner} = await openPicker();
	const row = [...inner.querySelectorAll(".charsheet__material-option")]
		.find(it => it.querySelector(".charsheet__material-option-name").textContent.trim() === "Stormquiver");
	const btn = row.querySelector(".charsheet__material-option-btn");
	const hover = row.querySelector(".charsheet__material-option-info [data-vet-page]");
	hover.removeAttribute("onclick");
	hover.dispatchEvent(new MouseEvent("click", {bubbles: true}));
	expect(btn.getAttribute("aria-expanded")).toBe("false");

	btn.click();
	expect(btn.getAttribute("aria-expanded")).toBe("true");
});
