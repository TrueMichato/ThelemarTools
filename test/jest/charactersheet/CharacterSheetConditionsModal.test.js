/** @jest-environment jsdom */
import {jest} from "@jest/globals";
import "./setup.js";

globalThis.e_ = ({outer}) => {
	const template = document.createElement("template");
	template.innerHTML = outer;
	return template.content.firstElementChild;
};
globalThis.ee = (strings, ...values) => {
	const template = document.createElement("template");
	template.innerHTML = strings.reduce((html, part, index) => `${html}${part}${index < values.length ? `<span data-slot="${index}"></span>` : ""}`, "");
	values.forEach((value, index) => template.content.querySelector(`[data-slot="${index}"]`).replaceWith(value));
	return template.content.firstElementChild;
};
globalThis.EventUtil = {isInInput: event => /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)};
globalThis.MiscUtil.debounce = (callback, delay) => {
	let timer;
	return (...args) => {
		clearTimeout(timer);
		timer = setTimeout(() => callback(...args), delay);
	};
};

let modal;
globalThis.UiUtil.pGetShowModal = async opts => {
	const root = document.createElement("div");
	root.innerHTML = "<h4>Add Condition</h4><div class='ve-ui-modal__scroller'></div>";
	if (opts.eleTitleSplit) root.append(opts.eleTitleSplit);
	const footer = opts.hasFooter ? document.createElement("div") : null;
	if (footer) {
		footer.className = "ve-ui-modal__footer";
		root.append(footer);
	}
	document.body.append(root);
	modal = {
		eleModal: root,
		eleModalInner: root.querySelector(".ve-ui-modal__scroller"),
		eleModalFooter: footer,
		doClose: jest.fn(async accepted => {
			await opts.cbClose?.(accepted);
			root.remove();
		}),
	};
	return modal;
};

const {CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js");
const {CharacterSheetState} = await import("../../../js/charactersheet/charactersheet-state.js");
const {CharacterSheetCombat} = await import("../../../js/charactersheet/charactersheet-combat.js");

const catalog = [
	{name: "Blinded", source: "PHB", sourceAbbr: "PHB"},
	{name: "Blinded", source: "XPHB", sourceAbbr: "XPHB"},
	{name: "Poisoned", source: "PHB", sourceAbbr: "PHB"},
];

function makePage (priority = null, conditions = catalog) {
	document.body.innerHTML = "<button id='trigger'>Add condition</button><div id='charsheet-skills'></div><div id='charsheet-conditions'></div>";
	document.querySelector("#trigger").focus();
	const page = Object.create(CharacterSheetPage.prototype);
	page._state = new CharacterSheetState();
	page._state.setPrioritySources(priority);
	page._state.addLoreSkill("Heraldry", 2);
	page.getConditionsList = () => conditions;
	page.getSkillsList = () => page._state.getLoreSkills();
	page.getConditionLinkWithSource = name => name;
	page._saveCurrentCharacter = jest.fn();
	page._renderActiveStates = jest.fn();
	page._renderCharacter = () => page._renderSkills();
	page._renderSkills();
	return page;
}

const choice = (name = "Blinded", source = "XPHB") => modal.eleModal.querySelector(`[data-condition-name="${name}"][data-condition-source="${source}"]`);
const confirm = () => [...modal.eleModal.querySelectorAll("button")].find(button => /Select Condition|^Apply /.test(button.textContent));
const input = value => {
	const search = modal.eleModal.querySelector("input[type=text]");
	search.value = value;
	search.dispatchEvent(new Event("input", {bubbles: true}));
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => {
	jest.restoreAllMocks();
});

describe("real condition picker callbacks", () => {
	test.each(["charsheet-btn-add-condition", "charsheet-combat-add-condition"])("Escape restores %s even when clicking its icon did not focus the button", async id => {
		const page = makePage();
		const button = document.createElement("button");
		button.id = id;
		button.innerHTML = "<span>+</span>";
		document.body.append(button);

		const unrelatedListeners = jest.spyOn(document, "addEventListener").mockImplementation(() => {});
		if (id === "charsheet-combat-add-condition") page._combat = new CharacterSheetCombat(page);
		else {
			page._editing = {init: jest.fn()};
			for (const method of ["_initThemePicker", "_initTextSizePicker", "_initFontPicker", "_initDicePicker", "_initSecondaryHeader", "_initPortraitHandlers"]) page[method] = jest.fn();
			page._initEventListeners();
		}
		unrelatedListeners.mockRestore();

		button.firstElementChild.click();
		await tick();
		choice("Poisoned", "PHB").click();
		const search = modal.eleModal.querySelector("input[type=text]");
		search.focus();
		search.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
		await tick();
		await tick();
		expect(document.activeElement).toBe(button);
		expect(page._state.getConditions()).toEqual([]);
	});

	test.each([null, ["XPHB"], ["Missing"]])("opens and applies an exact source with priority %j", async priority => {
		const page = makePage(priority);
		await page._onAddCondition();
		expect(modal.eleModal.querySelector(".charsheet__conditions-modal-body")).not.toBeNull();
		expect(confirm().disabled).toBe(true);
		choice().click();
		expect(confirm().disabled).toBe(false);
		expect(modal.eleModalFooter.contains(confirm())).toBe(true);
		confirm().click();
		await tick();
		expect(page._state.getConditions()).toEqual([{name: "Blinded", source: "XPHB"}]);
		const fresh = new CharacterSheetState();
		fresh.loadFromJson(page._state.toJson());
		expect(fresh.getConditions()).toEqual([{name: "Blinded", source: "XPHB"}]);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
	});

	test("hiding a selection clears Apply immediately, including during the debounce interval", async () => {
		const page = makePage(["PHB", "XPHB"]);
		await page._onAddCondition();
		choice().click();
		input("Poisoned");
		confirm().click();
		expect(page._state.getConditions()).toEqual([]);
		expect(confirm().disabled).toBe(true);
		expect(confirm().textContent).toBe("Select Condition");
		await new Promise(resolve => setTimeout(resolve, 180));
		expect(modal.eleModal.querySelectorAll(".selected")).toHaveLength(0);
	});

	test("retains visible selection and clears it when its source is removed", async () => {
		const page = makePage(["PHB", "XPHB"]);
		await page._onAddCondition();
		choice().click();
		input("Blinded");
		await new Promise(resolve => setTimeout(resolve, 180));
		expect(choice().classList.contains("selected")).toBe(true);
		expect(confirm().disabled).toBe(false);
		const source = modal.eleModal.querySelector("input[value=\"XPHB\"]");
		source.checked = false;
		source.dispatchEvent(new Event("change"));
		expect(confirm().disabled).toBe(true);
		expect(modal.eleModal.querySelectorAll(".selected")).toHaveLength(0);
	});

	test("empty and fully applied catalogs do not create a dead modal", async () => {
		const toast = jest.spyOn(JqueryUtil, "doToast");
		const page = makePage(null, []);
		modal = null;
		await page._onAddCondition();
		expect(modal).toBeNull();
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning"}));
		page.getConditionsList = () => [catalog[0]];
		page._state.addCondition(catalog[0]);
		await page._onAddCondition();
		expect(modal).toBeNull();
	});

	test("immune and unselected rows cannot apply, including immunity gained after selection", async () => {
		const page = makePage(["PHB", "XPHB"]);
		page._state.addConditionImmunity("blinded");
		await page._onAddCondition();
		choice().click();
		confirm().click();
		expect(confirm().disabled).toBe(true);
		expect(page._state.getConditions()).toEqual([]);
		choice("Poisoned", "PHB").click();
		page._state.addConditionImmunity("poisoned");
		confirm().click();
		expect(confirm().disabled).toBe(true);
		expect(modal.eleModal.querySelectorAll(".selected")).toHaveLength(0);
		expect(page._state.getConditions()).toEqual([]);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
	});

	test("State refusal clears selection and reports a warning instead of saving success", async () => {
		const page = makePage(["PHB", "XPHB"]);
		const toast = jest.spyOn(JqueryUtil, "doToast");
		await page._onAddCondition();
		choice().click();
		page._state.addCondition({name: "Blinded", source: "XPHB"});
		confirm().click();
		expect(confirm().disabled).toBe(true);
		expect(modal.eleModal.querySelectorAll(".selected")).toHaveLength(0);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		expect(modal.doClose).not.toHaveBeenCalled();
		expect(toast).toHaveBeenCalledWith(expect.objectContaining({type: "warning"}));
	});

	test("a surfaced render failure closes and cleans up without allowing another application", async () => {
		const page = makePage(["XPHB"]);
		const failure = new Error("Renderer unavailable");
		const surfaced = [];
		window.addEventListener("error", event => {
			surfaced.push(event.error);
			event.preventDefault();
		}, {once: true});
		page._renderCharacter = () => { throw failure; };
		const add = jest.spyOn(document, "addEventListener");
		const remove = jest.spyOn(document, "removeEventListener");
		await page._onAddCondition();
		const handler = add.mock.calls.find(([type]) => type === "click")[1];
		choice().click();
		const button = confirm();
		button.click();
		await tick();
		button.click();
		expect(surfaced).toEqual([failure]);
		expect(page._state.getConditions()).toEqual([{name: "Blinded", source: "XPHB"}]);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		expect(modal.doClose).toHaveBeenCalledTimes(1);
		expect(remove).toHaveBeenCalledWith("click", handler);
	});

	test.each(["Cancel", "Close", "Escape", "caller close"])("cleans the exact listener on %s without applying and restores focus", async close => {
		const page = makePage(["XPHB"]);
		const add = jest.spyOn(document, "addEventListener");
		const remove = jest.spyOn(document, "removeEventListener");
		await page._onAddCondition();
		choice().click();
		const handler = add.mock.calls.find(([type]) => type === "click")[1];
		if (close === "caller close") await modal.doClose(false);
		else if (close === "Escape") {
			const search = modal.eleModal.querySelector("input[type=text]");
			search.focus();
			search.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
		} else {
			[...modal.eleModal.querySelectorAll("button")].find(button => button.textContent === close || button.getAttribute("aria-label") === close).click();
		}
		await tick();
		await tick();
		expect(remove).toHaveBeenCalledWith("click", handler);
		expect(page._state.getConditions()).toEqual([]);
		expect(page._saveCurrentCharacter).not.toHaveBeenCalled();
		expect(document.activeElement.id).toBe("trigger");
	});

	test("double-click and a stale confirm cannot apply twice; Poisoned refreshes the Lore passive", async () => {
		const page = makePage(["PHB"]);
		await page._onAddCondition();
		const button = confirm();
		choice("Poisoned", "PHB").dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
		button.click();
		await tick();
		expect(page._state.getConditions()).toEqual([{name: "Poisoned", source: "PHB"}]);
		expect(page._saveCurrentCharacter).toHaveBeenCalledTimes(1);
		expect(document.querySelector(".charsheet__lore-skill-passive").textContent).toBe("9");
		document.querySelector(".charsheet__condition-remove").click();
		expect(page._state.getConditions()).toEqual([]);
		expect(document.querySelector(".charsheet__lore-skill-passive").textContent).toBe("14");
	});
});
