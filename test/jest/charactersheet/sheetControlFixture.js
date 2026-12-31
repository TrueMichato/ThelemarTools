import {CharacterSheetControl} from "../../../js/charactersheet/charactersheet-control.js";

// Controller tests supply a grant instead of a browser. Two-tab exclusion,
// consent and grant invalidation are exercised with real Web Locks in Playwright.
export function grantSheetEditor (page, id = page._currentCharacterId) {
	const create = ({pLoad}) => {
		const controller = new AbortController();
		const token = () => controller.signal.aborted ? null : controller.signal;
		return {
			phase: "editor",
			getEditToken: token,
			getOwnerSignal: token,
			notifySaved: () => {},
			start: async () => await pLoad({isEditor: true, signal: token()}) !== false,
			stop: async () => { controller.abort(); return true; },
		};
	};
	const editing = page._editing = new CharacterSheetControl(page, {create, withLocks: (_opts, fn) => fn(), canPersist: async () => true});
	editing.id = id;
	editing.active = create({});
	return page;
}
