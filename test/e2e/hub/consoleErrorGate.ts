import {expect, test, type BrowserContext, type ConsoleMessage, type Page, type TestInfo} from "@playwright/test";

/**
 * Suite-wide browser console-error gate for the Campaign Hub Playwright suite.
 *
 * Every page a Hub test opens is watched for uncaught page errors (`pageerror`) and `console.error` messages.
 * Any error that is not explicitly allowed fails the test. Specs opt in to an error they deliberately provoke with
 * {@link allowHubConsoleErrors}, scoped as narrowly as possible and always with a reason. Wildcard patterns are
 * rejected so an allowance can never silently swallow unrelated errors.
 *
 * Specs import `test`/`expect` from `./fixtures`, whose auto fixture watches every context/page and asserts at
 * teardown. The Hub page objects also call {@link watchHubConsoleErrors}, so a spec that still imports
 * `@playwright/test` directly records a soft failure when a watched page closes.
 */

export type HubConsoleErrorKind = "pageerror" | "console";

export interface HubConsoleErrorAllowance {
	/** Restrict to uncaught page errors or `console.error` messages. Omit to match both. */
	kind?: HubConsoleErrorKind;
	/** Matched against the error message / console text. Must not match arbitrary text. */
	message: RegExp;
	/**
	 * Matched against the error's source URL: the console message location (for "Failed to load resource" this is
	 * the failed request URL) or the first script URL in a page error's stack.
	 */
	url?: RegExp;
	/** Why this error is expected. Required. */
	reason: string;
}

export interface HubSharedConsoleErrorAllowance extends HubConsoleErrorAllowance {
	/** Restrict a shared entry to one spec file (basename), e.g. `campaign-overview.spec.ts`. */
	spec?: string;
	/** Restrict a shared entry to one test, by its exact title. */
	title?: string;
}

export interface HubConsoleErrorRecord {
	kind: HubConsoleErrorKind;
	text: string;
	sourceUrl: string | null;
	pageUrl: string;
	detail: string | null;
}

/**
 * Errors allowed for every Hub spec. Keep this tiny: prefer a local {@link allowHubConsoleErrors} opt-in in the spec
 * that provokes the error.
 */
export const SHARED_HUB_CONSOLE_ALLOWLIST: readonly HubSharedConsoleErrorAllowance[] = Object.freeze([
	{
		message: /^(?:Failed to register a ServiceWorker .* )?An SSL certificate error occurred when fetching the script\.$/,
		reason: "Harness noise: the disposable stack serves a self-signed certificate, so Chromium refuses to fetch the site ServiceWorker script (reported by the browser and re-logged by Workbox). Production uses a trusted certificate.",
	},
	{
		// TODO(campaign-overview.spec.ts): move to a local allowHubConsoleErrors opt-in once that spec imports ./fixtures.
		spec: "campaign-overview.spec.ts",
		title: "campaign overview remains role-aware across responsive day and night states",
		kind: "console",
		message: /^Failed to load resource: the server responded with a status of 404 \((?:Not Found)?\)$/,
		url: /\/api\/campaigns\/[^/?#]+\//,
		reason: "Archiving the campaign deliberately invalidates authorization-scoped campaign reads that are already in flight; the spec's own collector exempts these 404s.",
	},
	{
		// TODO(campaign-overview.spec.ts): move to a local allowHubConsoleErrors opt-in once that spec imports ./fixtures.
		spec: "campaign-overview.spec.ts",
		title: "HTTP authorization loss conceals campaign data even when realtime cannot report it",
		kind: "console",
		message: /^Failed to load resource: the server responded with a status of 404 \((?:Not Found)?\)$/,
		url: /\/api\/(?:campaigns\/[^/?#]+\/[a-z-]+|characters\?campaignId=[^&#]+)$/,
		reason: "The DM removes the player while the player's realtime socket is blocked; the player's campaign reads then return the non-enumerating 404 that proves HTTP-side concealment.",
	},
	// TODO(campaign-overview.spec.ts): move the entries below to local allowHubConsoleErrors opt-ins once that spec
	// imports ./fixtures. Each mirrors a route.fulfill provocation in the named test.
	campaignOverviewEntry("DM inspection is read-only and condition actions use the canonical picker", hubResourceFailure({
		status: 503,
		url: /\/(?:js\/hub\/hub-condition-catalog\.js(?:\?retry=\d+)?|data\/conditionsdiseases\.json|api\/characters\/[^/?#]+|api\/campaigns\/[^/?#]+\/actions)$/,
		reason: "The test fails the first condition-module load, condition-data load, DM projection read, and pending-action refresh with synthetic 503s to prove each recovers.",
	})),
	campaignOverviewEntry("DM inspection is read-only and condition actions use the canonical picker", {
		kind: "console",
		message: /^Effect committed but pending-action refresh failed: HubApiError: temporary pending-action refresh failure\b/,
		url: /\/js\/hub\/hub-page\.js$/,
		reason: "hub-page.js logs the deliberately failed pending-action refresh after a committed effect; the form status already tells the user to Refresh.",
	}),
	campaignOverviewEntry("DM same-tab login ignores another account's failed owner recovery and stays live", hubResourceFailure({
		status: 503,
		url: /\/api\/characters\/[^/?#]+$/,
		reason: "The test fails the owner's character PATCH with a synthetic 503 to create a durable owner recovery record.",
	})),
	campaignOverviewEntry("DM same-tab login ignores another account's failed owner recovery and stays live", {
		kind: "console",
		message: /^Save error: HubApiError: \[object Object\]/,
		url: /\/js\/charactersheet\/charactersheet\.js$/,
		reason: "charactersheet.js logs the deliberately failed save; the synthetic body uses an object-shaped error the real BFF never sends, hence [object Object].",
	}),
	campaignOverviewEntry("condition catalog module retries exhaust without request storms", hubResourceFailure({
		status: 503,
		url: /\/js\/hub\/hub-condition-catalog\.js(?:\?retry=\d+)?$/,
		reason: "The test fails every condition-module load with a synthetic 503 to prove retries stop at the budget.",
	})),
	campaignOverviewEntry("peer shared profiles render as visible native disclosures", hubResourceFailure({
		status: 503,
		url: /\/api\/campaigns\/[^/?#]+\/snapshot$/,
		reason: "The test fails a snapshot refresh with a synthetic 503 to prove the stale-profile guard.",
	})),
]);

function campaignOverviewEntry (title: string, allowance: HubConsoleErrorAllowance): HubSharedConsoleErrorAllowance {
	return {...allowance, spec: "campaign-overview.spec.ts", title};
}

const WILDCARD_PROBES = ["", "hub-console-error-gate::unrelated-wildcard-probe"];
const HUB_GATE_TITLE = "Unexpected browser console errors. If an error is deliberately provoked, opt in locally with allowHubConsoleErrors({kind, message, url, reason}); otherwise fix the page";

interface TestState {
	testId: string;
	file: string;
	title: string;
	errors: (HubConsoleErrorRecord & {isReported: boolean})[];
	allowances: HubConsoleErrorAllowance[];
	isFixtureActive: boolean;
}

const watchedTargets = new WeakSet<Page | BrowserContext>();
const testStates = new Map<string, TestState>();

function getCurrentTestInfo (): TestInfo | null {
	try {
		return test.info();
	} catch {
		return null;
	}
}

function getBasename (path: string): string {
	return path.split(/[\\/]/).pop() || path;
}

function getTestState (testInfo: TestInfo): TestState {
	let state = testStates.get(testInfo.testId);
	if (state) return state;
	// A worker runs one test at a time, so any other state belongs to a finished test.
	testStates.clear();
	state = {testId: testInfo.testId, file: getBasename(testInfo.file), title: testInfo.title, errors: [], allowances: [], isFixtureActive: false};
	testStates.set(testInfo.testId, state);
	return state;
}

function getNonGlobalRegExp (regExp: RegExp): RegExp {
	return new RegExp(regExp.source, regExp.flags.replace(/[gy]/g, ""));
}

function validateAllowance<T extends HubConsoleErrorAllowance> (allowance: T): T {
	if (!allowance || typeof allowance !== "object") throw new Error("A Hub console-error allowance must be an object.");
	if (typeof allowance.reason !== "string" || !allowance.reason.trim()) {
		throw new Error(`Hub console-error allowance ${String(allowance.message)} needs a non-empty reason.`);
	}
	if (allowance.kind != null && allowance.kind !== "pageerror" && allowance.kind !== "console") {
		throw new Error(`Hub console-error allowance kind must be "pageerror" or "console", not ${JSON.stringify(allowance.kind)}.`);
	}
	for (const field of ["message", "url"] as const) {
		const regExp = allowance[field];
		if (regExp == null && field === "url") continue;
		if (!(regExp instanceof RegExp)) throw new Error(`Hub console-error allowance ${field} must be a RegExp.`);
		const probe = getNonGlobalRegExp(regExp);
		if (WILDCARD_PROBES.some(text => probe.test(text))) {
			throw new Error(`Hub console-error allowance ${field} ${String(regExp)} is a wildcard; scope it to the exact expected error.`);
		}
	}
	return {
		...allowance,
		message: getNonGlobalRegExp(allowance.message),
		url: allowance.url ? getNonGlobalRegExp(allowance.url) : undefined,
	};
}

SHARED_HUB_CONSOLE_ALLOWLIST.forEach(validateAllowance);

function isAllowed (record: HubConsoleErrorRecord, allowance: HubConsoleErrorAllowance): boolean {
	if (allowance.kind && allowance.kind !== record.kind) return false;
	if (!allowance.message.test(record.text)) return false;
	if (allowance.url && !(record.sourceUrl && allowance.url.test(record.sourceUrl))) return false;
	return true;
}

function getUnexpectedErrors (state: TestState): (HubConsoleErrorRecord & {isReported: boolean})[] {
	const allowances = [
		...SHARED_HUB_CONSOLE_ALLOWLIST.filter(allowance => (!allowance.spec || allowance.spec === state.file)
			&& (!allowance.title || allowance.title === state.title)),
		...state.allowances,
	];
	return state.errors.filter(record => !record.isReported && !allowances.some(allowance => isAllowed(record, allowance)));
}

export function formatHubConsoleError (record: HubConsoleErrorRecord): string {
	return [
		`[${record.kind}] ${record.text}`,
		record.detail ? `  ${record.detail}` : null,
		record.sourceUrl ? `  source: ${record.sourceUrl}` : null,
		`  page: ${record.pageUrl}`,
	].filter(Boolean).join("\n");
}

function record (entry: HubConsoleErrorRecord): void {
	const testInfo = getCurrentTestInfo();
	if (!testInfo) return;
	getTestState(testInfo).errors.push({...entry, isReported: false});
}

function getPageErrorSource (error: Error): {sourceUrl: string | null; detail: string | null} {
	const frame = String(error.stack || "").split("\n").slice(1).map(line => line.trim()).find(line => line.startsWith("at "));
	const sourceUrl = frame?.match(/(https?:\/\/[^\s)]+?)(?::\d+){0,2}\)?$/)?.[1] || null;
	return {sourceUrl, detail: frame || null};
}

function getPageUrl (page: Page): string {
	try {
		return page.url();
	} catch {
		return "(unknown)";
	}
}

function reportSoftFailuresOnClose (): void {
	const testInfo = getCurrentTestInfo();
	if (!testInfo) return;
	const state = testStates.get(testInfo.testId);
	if (!state || state.isFixtureActive) return;
	const unexpected = getUnexpectedErrors(state);
	unexpected.forEach(entry => { entry.isReported = true; });
	if (unexpected.length) expect.soft(unexpected.map(formatHubConsoleError), HUB_GATE_TITLE).toEqual([]);
}

function watchPage (page: Page): void {
	if (watchedTargets.has(page)) return;
	watchedTargets.add(page);
	page.on("pageerror", error => record({
		kind: "pageerror",
		text: error.message,
		...getPageErrorSource(error),
		pageUrl: getPageUrl(page),
	}));
	page.on("console", (message: ConsoleMessage) => {
		if (message.type() !== "error") return;
		record({
			kind: "console",
			text: message.text(),
			sourceUrl: message.location().url || null,
			detail: null,
			pageUrl: getPageUrl(page),
		});
	});
	page.once("close", reportSoftFailuresOnClose);
}

function isBrowserContext (target: Page | BrowserContext): target is BrowserContext {
	return typeof (target as BrowserContext).pages === "function" && typeof (target as Page).goto !== "function";
}

/** Watch a page, or a context plus every current and future page in it (including popups). Idempotent. */
export function watchHubConsoleErrors (target: Page | BrowserContext): void {
	if (isBrowserContext(target)) {
		if (watchedTargets.has(target)) return;
		watchedTargets.add(target);
		target.pages().forEach(watchPage);
		target.on("page", watchPage);
		return;
	}
	watchPage(target);
}

/**
 * Opt the current test in to specific expected browser errors. Call from the test body (or a `beforeEach`); every
 * allowance needs a reason and must not be a wildcard. Allowances apply only to the test that registered them.
 */
export function allowHubConsoleErrors (...allowances: HubConsoleErrorAllowance[]): void {
	const testInfo = getCurrentTestInfo();
	if (!testInfo) throw new Error("allowHubConsoleErrors must be called while a test is running.");
	if (!allowances.length) throw new Error("allowHubConsoleErrors needs at least one allowance.");
	getTestState(testInfo).allowances.push(...allowances.map(validateAllowance));
}

/**
 * Allowance for Chromium's automatic `Failed to load resource: the server responded with a status of N (Text)` console
 * error. The status text is optional because Chromium omits it over HTTP/2.
 */
export function hubResourceFailure ({status, url, reason}: {status: number; url: RegExp; reason: string}): HubConsoleErrorAllowance {
	if (!Number.isInteger(status) || status < 400 || status > 599) throw new Error(`Hub resource-failure status ${status} must be a 4xx or 5xx code.`);
	return {
		kind: "console",
		message: new RegExp(`^Failed to load resource: the server responded with a status of ${status} \\((?:[A-Za-z' -]+)?\\)$`),
		url,
		reason,
	};
}

/** Allowance for Chromium's `Failed to load resource: net::ERR_*` console error after an aborted or offline request. */
export function hubNetworkFailure ({error, url, reason}: {error: `ERR_${string}`; url: RegExp; reason: string}): HubConsoleErrorAllowance {
	if (!/^ERR_[A-Z_]+$/.test(error)) throw new Error(`Hub network-failure code ${error} must look like ERR_FAILED.`);
	return {kind: "console", message: new RegExp(`^Failed to load resource: net::${error}$`), url, reason};
}

/** Fixture hook: start owning the current test's gate. */
export function beginHubConsoleErrorGate (testInfo: TestInfo): void {
	getTestState(testInfo).isFixtureActive = true;
}

/** Fixture hook: fail the current test on any unallowlisted error and release its state. */
export function finishHubConsoleErrorGate (testInfo: TestInfo): void {
	const state = testStates.get(testInfo.testId);
	testStates.delete(testInfo.testId);
	if (!state) return;
	expect(getUnexpectedErrors(state).map(formatHubConsoleError), HUB_GATE_TITLE).toEqual([]);
}
