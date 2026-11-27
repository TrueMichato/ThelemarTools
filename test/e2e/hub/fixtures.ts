import {test as base, type Browser} from "@playwright/test";
import {beginHubConsoleErrorGate, finishHubConsoleErrorGate, watchHubConsoleErrors} from "./consoleErrorGate";

export {expect} from "@playwright/test";
export {allowHubConsoleErrors, hubNetworkFailure, hubResourceFailure, type HubConsoleErrorAllowance} from "./consoleErrorGate";

type BrowserMethodName = "newContext" | "newPage";

function wrapBrowserMethod<K extends BrowserMethodName> (browser: Browser, name: K, wrap: (original: Browser[K]) => Browser[K]): () => void {
	const hadOwn = Object.prototype.hasOwnProperty.call(browser, name);
	const original = browser[name];
	browser[name] = wrap(original.bind(browser) as Browser[K]);
	return () => {
		if (hadOwn) browser[name] = original;
		else delete (browser as Partial<Browser>)[name];
	};
}

/**
 * Hub `test`: fails each test on unallowlisted browser console errors from every page it opens.
 * See `consoleErrorGate.ts` and `allowHubConsoleErrors`.
 */
export const test = base.extend<{hubConsoleErrorGate: void}>({
	hubConsoleErrorGate: [async ({browser}, use, testInfo) => {
		beginHubConsoleErrorGate(testInfo);
		const restorers = [
			wrapBrowserMethod(browser, "newContext", newContext => (async (...args) => {
				const context = await newContext(...args);
				watchHubConsoleErrors(context);
				return context;
			}) as Browser["newContext"]),
			wrapBrowserMethod(browser, "newPage", newPage => (async (...args) => {
				const page = await newPage(...args);
				watchHubConsoleErrors(page.context());
				return page;
			}) as Browser["newPage"]),
		];
		try {
			await use();
		} finally {
			restorers.reverse().forEach(restore => restore());
		}
		finishHubConsoleErrorGate(testInfo);
	}, {auto: true}],
	context: async ({context}, use) => {
		watchHubConsoleErrors(context);
		await use(context);
	},
});
