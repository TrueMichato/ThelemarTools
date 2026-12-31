import {jest} from "@jest/globals";
import "./setup.js";
import {grantSheetEditor} from "./sheetControlFixture.js";
import "../../../js/charactersheet/charactersheet-state.js";

const CharacterSheetState = globalThis.CharacterSheetState;
let CharacterSheetPage;
let restoreBackend = () => {};

beforeAll(async () => {
	globalThis.window = {
		addEventListener: () => {},
		location: new URL("http://test/charactersheet.html"),
		history: {replaceState: () => {}},
	};
	globalThis.document = {getElementById: () => null, querySelector: () => null, addEventListener: () => {}};
	({CharacterSheetPage} = await import("../../../js/charactersheet/charactersheet.js"));
});
afterEach(() => restoreBackend());

// Mock escapeQuotes if not present
if (!String.prototype.escapeQuotes) {
	String.prototype.escapeQuotes = function () {
		return this.replace(/'/g, "&#39;").replace(/"/g, "&quot;");
	};
}

function createMockController (characters = []) {
	const storedCharacters = [...characters];
	const device = new Map();
	window.localStorage = {getItem: key => device.get(key), removeItem: key => device.delete(key)};
	const sync = new Map();
	const replacements = {
		pGet: jest.fn(async (key) => {
			if (key === "charsheet-characters") return structuredClone(storedCharacters);
			return null;
		}),
		pSet: jest.fn(async (key, value) => {
			if (key === "charsheet-characters") {
				storedCharacters.length = 0;
				storedCharacters.push(...value);
			}
		}),
		pGetForPage: jest.fn(async () => null),
		pSetForPage: jest.fn(async () => {}),
		syncGet: key => sync.get(key) ?? null,
		syncSet: (key, value) => sync.set(key, value),
		syncRemove: key => sync.delete(key),
	};
	const methods = Object.keys(replacements);
	const originals = methods.map(method => StorageUtil[method]);
	Object.assign(StorageUtil, replacements);
	const originalToast = JqueryUtil.doToast;
	const inputMethods = ["pGetUserMultipleChoice", "pGetUserBoolean", "pGetUserString"];
	const originalInputs = inputMethods.map(method => InputUiUtil[method]);
	JqueryUtil.doToast = jest.fn();
	inputMethods.forEach(method => { InputUiUtil[method] = jest.fn(async () => null); });
	restoreBackend = () => {
		methods.forEach((method, i) => { StorageUtil[method] = originals[i]; });
		inputMethods.forEach((method, i) => { InputUiUtil[method] = originalInputs[i]; });
		JqueryUtil.doToast = originalToast;
	};

	const controller = new CharacterSheetPage();
	controller._state = new CharacterSheetState();
	controller._currentCharacterId = characters[0]?.id || null;
	grantSheetEditor(controller);
	controller._selCharacter = {value: "", innerHTML: "", insertAdjacentHTML: jest.fn()};
	controller._renderCharacter = jest.fn();
	jest.spyOn(controller, "_createNewCharacter");
	jest.spyOn(controller, "_pLoadCharacters");

	return {controller, storedCharacters, device};
}

function makeChar (id, name, classes = []) {
	return {id, name, classes: classes.map(c => ({name: c.name, source: c.source || "PHB", level: c.level || 1}))};
}

describe("CharacterSheetManageCharacters", () => {
	describe("library deletion", () => {
		it("names the chosen inactive target, escapes the label, and cancels without a write", async () => {
			const active = makeChar("a", "Twin");
			const other = makeChar("b", "Twin <b>two</b>", [{name: "Bard", level: 2}]);
			const {controller, storedCharacters} = createMockController([active, other]);
			const command = {action: "delete", id: "b", source: "saved", expected: other};
			await controller._pRunCharacterLibraryCommand(command);
			const prompt = InputUiUtil.pGetUserBoolean.mock.calls[0][0];
			expect(prompt.htmlDescription).toContain("Twin &lt;b&gt;two&lt;/b&gt; — Bard 2");
			expect(prompt.htmlDescription).toContain("ID b");
			expect(StorageUtil.pSet).not.toHaveBeenCalled();
			expect(controller._readCharacterDeletionMarker("b")).toBeNull();
			InputUiUtil.pGetUserBoolean.mockResolvedValue(true);
			await controller._pRunCharacterLibraryCommand(command);
			expect(storedCharacters).toEqual([active]);
			expect(controller._currentCharacterId).toBe("a");
			expect(controller._createNewCharacter).not.toHaveBeenCalled();
		});

		it.each(["edited", "rescued", "removed"])("refuses a %s target after confirmation, without staging any deletion", async change => {
			const a = makeChar("a", "Twin");
			const b = makeChar("b", "Twin");
			const {controller, storedCharacters} = createMockController([a, b]);
			InputUiUtil.pGetUserBoolean.mockImplementation(async () => {
				if (change === "edited") storedCharacters[1].notes = {backstory: "Restored without a revision"};
				if (change === "rescued") controller._writeActiveCharacterMirror({...b, _savedAt: Date.now()});
				if (change === "removed") storedCharacters.pop();
				return true;
			});
			const result = await controller._pRunCharacterLibraryCommand({action: "delete", id: "b", source: "saved", expected: b});
			expect(result.error).toMatch(/changed or was deleted/);
			expect(StorageUtil.pSet).not.toHaveBeenCalled();
			expect(controller._readCharacterDeletionMarker("b")).toBeNull();
			expect(controller._savedCharacters).toEqual(storedCharacters);
			if (change === "rescued") expect(controller._readActiveCharacterMirror("b")).toMatchObject({id: "b"});
		});

		it("rejects the entire confirmed bulk set when a newer recovery appears during type-to-confirm", async () => {
			const chars = ["a", "b", "c"].map(id => makeChar(id, "Same"));
			const {controller, storedCharacters} = createMockController(chars);
			InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(chars);
			InputUiUtil.pGetUserBoolean.mockResolvedValue(true);
			InputUiUtil.pGetUserString.mockImplementation(async () => {
				controller._writeActiveCharacterMirror({...chars[2], name: "Recent", _savedAt: 300});
				return "DELETE";
			});
			await controller._pRunCharacterLibraryCommand({action: "bulkDelete"});
			expect(InputUiUtil.pGetUserBoolean.mock.calls[0][0].htmlDescription).toContain("ID c");
			expect(storedCharacters).toEqual(chars);
			expect(StorageUtil.pSet).not.toHaveBeenCalled();
			expect(controller._readActiveCharacterMirror("c").name).toBe("Recent");
			for (const {id} of chars) expect(controller._readCharacterDeletionMarker(id)).toBeNull();
		});
	});

	describe("_onManageCharacters", () => {
		it("should show warning toast when no saved characters exist", async () => {
			const {controller} = createMockController([]);

			await controller._onManageCharacters();

			expect(globalThis.JqueryUtil.doToast).toHaveBeenCalledWith(
				expect.objectContaining({type: "warning", content: "No saved characters to manage."}),
			);
			expect(globalThis.InputUiUtil.pGetUserMultipleChoice).not.toHaveBeenCalled();
		});

		it("should not delete if user cancels at selection stage", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, storedCharacters} = createMockController(chars);
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(null);

			await controller._onManageCharacters();

			expect(globalThis.InputUiUtil.pGetUserBoolean).not.toHaveBeenCalled();
			expect(storedCharacters).toHaveLength(2);
		});

		it("should not delete if user cancels at confirmation stage", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, storedCharacters} = createMockController(chars);
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(false);

			await controller._onManageCharacters();

			expect(globalThis.StorageUtil.pSet).not.toHaveBeenCalled();
			expect(storedCharacters).toHaveLength(2);
		});

		it("should delete selected characters after confirmation (1-2 characters, no type-to-confirm)", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
				makeChar("c3", "Cael", [{name: "Wizard", level: 7}]),
			];
			const {controller, storedCharacters, device} = createMockController(chars);
			controller._currentCharacterId = "c3"; // Not among deleted
			grantSheetEditor(controller);
			device.set("charsheet-last-character-id", "b2");

			// Select 2 characters (under threshold for type-to-confirm)
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0], chars[1]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);

			await controller._onManageCharacters();

			// Should NOT prompt for type-to-confirm (only 2 selected)
			expect(globalThis.InputUiUtil.pGetUserString).not.toHaveBeenCalled();
			expect(device.has("charsheet-last-character-id")).toBe(false);

			// Should have saved the remaining character
			expect(globalThis.StorageUtil.pSet).toHaveBeenCalledWith(
				"charsheet-characters",
				[expect.objectContaining({id: "c3", name: "Cael"})],
			);
			expect(storedCharacters).toHaveLength(1);
			expect(storedCharacters[0].id).toBe("c3");

			// Should NOT have reset current character (c3 was not deleted)
			expect(controller._createNewCharacter).not.toHaveBeenCalled();

			// Should show success toast
			expect(globalThis.JqueryUtil.doToast).toHaveBeenCalledWith(
				expect.objectContaining({type: "success", content: "Deleted 2 characters."}),
			);
		});

		it("should require type-to-confirm when deleting 3+ characters", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
				makeChar("c3", "Cael", [{name: "Wizard", level: 7}]),
				makeChar("d4", "Dawn", [{name: "Cleric", level: 4}]),
			];
			const {controller, storedCharacters} = createMockController(chars);
			controller._currentCharacterId = "d4";
			grantSheetEditor(controller);

			// Select 3 characters (reaches type-to-confirm threshold)
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0], chars[1], chars[2]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);
			globalThis.InputUiUtil.pGetUserString.mockResolvedValue("DELETE");

			await controller._onManageCharacters();

			// Should prompt for type-to-confirm
			expect(globalThis.InputUiUtil.pGetUserString).toHaveBeenCalled();
			const stringCallOpts = globalThis.InputUiUtil.pGetUserString.mock.calls[0][0];
			expect(stringCallOpts.title).toBe("Final Confirmation");
			expect(stringCallOpts.fnIsValid("DELETE")).toBe(true);
			expect(stringCallOpts.fnIsValid("delete")).toBe(false);
			expect(stringCallOpts.fnIsValid("nope")).toBe(false);

			// Should have deleted 3, kept 1
			expect(storedCharacters).toHaveLength(1);
			expect(storedCharacters[0].id).toBe("d4");
		});

		it("should abort if type-to-confirm text is wrong", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
				makeChar("c3", "Cael", [{name: "Wizard", level: 7}]),
			];
			const {controller, storedCharacters} = createMockController(chars);

			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(chars);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);
			globalThis.InputUiUtil.pGetUserString.mockResolvedValue("nope");

			await controller._onManageCharacters();

			// Should NOT have persisted any deletion
			expect(globalThis.StorageUtil.pSet).not.toHaveBeenCalled();
			expect(storedCharacters).toHaveLength(3);
		});

		it("should switch to new character when the active character is deleted", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, storedCharacters} = createMockController(chars);
			controller._currentCharacterId = "a1";

			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);

			await controller._onManageCharacters();

			expect(controller._createNewCharacter).toHaveBeenCalled();
			expect(controller._selCharacter.value).toBe("");
			expect(storedCharacters).toHaveLength(1);
			expect(storedCharacters[0].id).toBe("b2");
		});

		it("should handle deleting ALL characters", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, storedCharacters} = createMockController(chars);
			controller._currentCharacterId = "a1";

			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(chars);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);

			await controller._onManageCharacters();

			expect(controller._createNewCharacter).toHaveBeenCalled();
			expect(storedCharacters).toHaveLength(0);
			expect(controller._selCharacter.value).toBe("");
		});

		it("should pass correct labels with class info to the selection modal", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Unnamed", []),
				makeChar("c3", "Bree", [{name: "Rogue", level: 3}, {name: "Fighter", level: 2}]),
			];
			const {controller} = createMockController(chars);
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(null);

			await controller._onManageCharacters();

			const callOpts = globalThis.InputUiUtil.pGetUserMultipleChoice.mock.calls[0][0];
			expect(callOpts.values).toHaveLength(3);

			// Test fnDisplay generates correct labels
			const label0 = callOpts.fnDisplay(chars[0]);
			expect(label0).toContain("Aelar");
			expect(label0).toContain("Fighter");
			expect(label0).toContain("5");

			const label1 = callOpts.fnDisplay(chars[1]);
			expect(label1).toBe("Unnamed");

			const label2 = callOpts.fnDisplay(chars[2]);
			expect(label2).toContain("Bree");
			expect(label2).toContain("Rogue/Fighter");
			expect(label2).toContain("5"); // total level = 3+2
		});

		it("should pass danger-styled description to selection modal", async () => {
			const chars = [makeChar("a1", "Aelar", [{name: "Fighter", level: 5}])];
			const {controller} = createMockController(chars);
			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue(null);

			await controller._onManageCharacters();

			const callOpts = globalThis.InputUiUtil.pGetUserMultipleChoice.mock.calls[0][0];
			expect(callOpts.htmlDescription).toContain("permanently delete");
			expect(callOpts.htmlDescription).toContain("cannot be undone");
		});

		it("should display confirmation with selected character names", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, device} = createMockController(chars);
			controller._currentCharacterId = "b2";
			grantSheetEditor(controller);
			device.set("charsheet-last-character-id", "a1");

			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(false);

			await controller._onManageCharacters();

			expect(device.get("charsheet-last-character-id")).toBe("a1");
			const confirmOpts = globalThis.InputUiUtil.pGetUserBoolean.mock.calls[0][0];
			expect(confirmOpts.title).toBe("Confirm Bulk Delete");
			expect(confirmOpts.htmlDescription).toContain("Aelar");
			expect(confirmOpts.htmlDescription).toContain("1 character");
			expect(confirmOpts.htmlDescription).toContain("cannot be undone");
			expect(confirmOpts.textYes).toContain("Delete 1 character");
		});

		it("should not affect current character if it was not selected for deletion", async () => {
			const chars = [
				makeChar("a1", "Aelar", [{name: "Fighter", level: 5}]),
				makeChar("b2", "Bree", [{name: "Rogue", level: 3}]),
			];
			const {controller, device} = createMockController(chars);
			controller._currentCharacterId = "b2";
			grantSheetEditor(controller);
			device.set("charsheet-last-character-id", "b2");

			globalThis.InputUiUtil.pGetUserMultipleChoice.mockResolvedValue([chars[0]]);
			globalThis.InputUiUtil.pGetUserBoolean.mockResolvedValue(true);

			await controller._onManageCharacters();

			expect(controller._createNewCharacter).not.toHaveBeenCalled();
			expect(controller._currentCharacterId).toBe("b2");
			expect(device.get("charsheet-last-character-id")).toBe("b2");
		});
	});
});
