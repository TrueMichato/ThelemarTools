import {
	DEFAULT_LENS,
	LENSES,
	LENS_STORAGE_KEY,
	MOUNTS,
	getStoredLens,
	isTypingTarget,
	lensForKey,
	nextRadioIndex,
	summaryParts,
} from "../../../js/partytracker/partytracker-shell.js";

describe("Party Tracker shell helpers", () => {
	test("keys 1–5 pick the five lenses in order; anything else picks none", () => {
		expect(LENSES.map(l => l.id)).toEqual(["combat", "exploration", "social", "travel", "skills"]);
		expect(["1", "2", "3", "4", "5"].map(lensForKey)).toEqual(LENSES.map(l => l.id));
		expect(lensForKey("6")).toBeNull();
		expect(lensForKey("a")).toBeNull();
	});

	test("the stored lens survives a reload, and a bad value falls back to Combat", () => {
		expect(getStoredLens({getItem: k => (k === LENS_STORAGE_KEY ? "travel" : null)})).toBe("travel");
		expect(getStoredLens({getItem: () => "nonsense"})).toBe(DEFAULT_LENS);
		expect(getStoredLens({getItem: () => { throw new Error("blocked"); }})).toBe(DEFAULT_LENS);
		expect(getStoredLens(null)).toBe(DEFAULT_LENS);
	});

	test("page shortcuts stay out of text fields but not buttons or checkboxes", () => {
		expect(isTypingTarget({tagName: "INPUT", type: "text"})).toBe(true);
		expect(isTypingTarget({tagName: "INPUT", type: "number"})).toBe(true);
		expect(isTypingTarget({tagName: "TEXTAREA"})).toBe(true);
		expect(isTypingTarget({tagName: "SELECT"})).toBe(true);
		expect(isTypingTarget({tagName: "DIV", isContentEditable: true})).toBe(true);
		expect(isTypingTarget({tagName: "INPUT", type: "checkbox"})).toBe(false);
		expect(isTypingTarget({tagName: "BUTTON"})).toBe(false);
		expect(isTypingTarget(null)).toBe(false);
	});

	test("the header summary counts characters and rounds the average level", () => {
		expect(summaryParts({count: 0})).toEqual({count: 0, countText: "No characters", avgText: null});
		expect(summaryParts({count: 1, avgLevel: 5})).toEqual({count: 1, countText: "1 character", avgText: "avg level 5"});
		expect(summaryParts({count: 4, avgLevel: 5.25})).toMatchObject({countText: "4 characters", avgText: "avg level 5.3"});
		expect(summaryParts({count: -2})).toMatchObject({count: 0, countText: "No characters"});
		expect(summaryParts()).toMatchObject({count: 0});
	});

	test("radio-group keys wrap with arrows and jump with Home/End", () => {
		expect(nextRadioIndex("ArrowRight", 6, 7)).toBe(0);
		expect(nextRadioIndex("ArrowDown", 2, 7)).toBe(3);
		expect(nextRadioIndex("ArrowLeft", 0, 7)).toBe(6);
		expect(nextRadioIndex("ArrowUp", 3, 7)).toBe(2);
		expect(nextRadioIndex("Home", 4, 7)).toBe(0);
		expect(nextRadioIndex("End", 0, 7)).toBe(6);
		expect(nextRadioIndex("Enter", 0, 7)).toBeNull();
		expect(nextRadioIndex("ArrowRight", 0, 0)).toBeNull();
	});

	test("mount ids are unique and page-prefixed", () => {
		const ids = Object.values(MOUNTS);
		expect(new Set(ids).size).toBe(ids.length);
		ids.forEach(id => expect(id).toMatch(/^pt-/));
	});
});
