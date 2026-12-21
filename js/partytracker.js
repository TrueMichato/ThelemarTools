// Party Tracker page entry point (partytracker.html).
//
// Phase 3 of the redesign: the page shell only. The colour theme goes on #pt-root before the page is shown, so it
// never paints in the default first; then the shell builds the header, the Settings overlay and the empty state.
// Later phases render the party table into the shell's mount points (see js/partytracker/partytracker-shell.js).
import {PT_THEMES, themeModel, themeRoot} from "./partytracker/partytracker-theme-model.js";
import {createShell} from "./partytracker/partytracker-shell.js";

const root = themeRoot();
themeModel.apply(root, themeModel.getStored());
root.hidden = false;

const getStorage = () => {
	try {
		return globalThis.localStorage || null;
	} catch {
		return null;
	}
};

export const shell = createShell({root, themeModel, themes: PT_THEMES, storage: getStorage()});
shell.setSummary({count: 0});
