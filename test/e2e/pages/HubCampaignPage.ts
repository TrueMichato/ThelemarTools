import {expect, type Locator, type Page, type Request, type Route, type WebSocketRoute} from "@playwright/test";
import {allowHubConsoleErrors, hubNetworkFailure, hubResourceFailure, watchHubConsoleErrors} from "../hub/consoleErrorGate";
import {HUB_PROTOCOL_VERSION} from "../../../js/hub/hub-capabilities.js";
import {waitForToolsLoaded} from "../utils/waitHelpers";
import {BuilderWizardPage} from "./BuilderWizardPage";

type HubSession = {
	signedIn: boolean;
	account: {id: string; displayName: string; status: string};
	entitlements?: string[];
	reauthenticationProviders?: string[];
	csrfToken: string;
};

type HubMemberProjection = {
	displayName: string;
	providerLabels?: string[];
};

type DeferredMemberProjection = {
	captured: Promise<{status: number; body: string}>;
	completed: Promise<void>;
	release: () => void;
	dispose: () => Promise<void>;
};

type HeldMemberProjectionResponses = {
	waitForCapturedCount: (count: number) => Promise<number>;
	release: () => void;
	dispose: () => Promise<void>;
};

type ProviderLabelInsertionObserver = {
	getInsertionCount: () => Promise<number>;
	dispose: () => Promise<void>;
};

type RoutedCampaignRealtime = {
	connected: Promise<void>;
	disconnectAndPauseReconnects: () => Promise<void>;
	resumeReconnects: () => Promise<void>;
};

const syntheticOAuthProviderLabels = {
	github: "GitHub",
	discord: "Discord",
	google: "Google",
} as const;

type CampaignPrimaryAction = "dm" | "character" | "character-setup" | "character-choice" | "read-only";

type MultiTargetView = {
	operationId: string;
	status: string;
	sourceCharacterId?: string;
	sourceResult?: Record<string, unknown>;
	capabilities?: {canFinalize?: boolean; canCancel?: boolean};
	targets: Array<{invitationId: string; status: string; targetRef?: string; result?: Record<string, unknown>}>;
};

type MultiTargetSheetFixtureHost = Window & {charSheet?: {
	_currentCharacterId?: string;
	_hubCampaignId?: string;
	_isHubOperationAuthorityPending?: boolean;
	_hubOperationAuthorityGeneration?: number;
	_hubRulesRefreshBlocked?: boolean;
	_isHubContextRefreshing?: boolean;
	_characterLoadGeneration?: number;
	_characterDocumentGeneration?: number;
	_hubContextGeneration?: number;
	_hubRealtimeGeneration?: number;
	_renderCharacter: () => void;
	_characterRepository?: {
		hasPendingResync: (characterId: string) => boolean;
		getSaveBlock: (characterId: string) => unknown;
		_buildReconciliationTracks: (options: {canonicalId: string}) => Record<string, {coverage: {revision: number | null; acceptedSequence: number | null}}>;
		_getCoverageBook: (characterId: string) => {live: {revision: number | null; acceptedSequence: number | null}};
		_getResyncFloorSequence: (characterId: string) => number;
		_pendingResync: Map<string, Array<{sequence?: number; resultingCharacterRevision?: number | null; changed?: boolean}>>;
	};
	_hubRealtime?: {
		getAuthorityGeneration: () => number;
		_active?: {client?: {_lastSequence: number; getConnectionState: () => {state: string}}};
	};
	_pRefreshHubRules: () => Promise<boolean>;
	_peerTargeting?: {
		_hasMultiCapability: () => boolean;
		_hasCapability: (resourceKind?: string) => boolean;
		_isSuspended: boolean;
		_isAuthorityRevalidating: boolean;
		_fnResolveMultiTargetSpell: (options: {spell?: {name?: string}}) => {
			sourceEntity: {type: string; uid: string; version: string};
			effectTemplateId: string;
			choice: {amount: number};
		} | null;
	};
}};

const HUB_API_URL = /^https?:\/\/[^/]+\/api\//;

/** The catalog-2 rules the E2E Hub offers, in render order (test-server enables stash self-service withdrawals). */
const E2E_CAMPAIGN_RULES_CATALOG_IDS = [
	"content.sources.allowed",
	"content.species.allowed",
	"content.editions.allowed",
	"tgtt.enabled",
	"rules.exhaustion.system",
	"tgtt.carry-weight",
	"tgtt.encumbrance-tiers",
	"tgtt.jumping",
	"tgtt.linguistics-bonus",
	"tgtt.critical-rolls",
	"peer-targeting.enabled",
	"inventory.stash.self-service-withdrawals",
];

function escapeRegExp (text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getCampaignApiUrl (campaignId: string, suffix: string): RegExp {
	return new RegExp(`/api/campaigns/${escapeRegExp(campaignId)}${suffix}$`);
}

function allowContentPolicyCopyRejection (): void {
	allowHubConsoleErrors(hubResourceFailure({
		status: 409,
		url: /\/api\/characters$/,
		reason: "The cloud copy deliberately uses content the campaign policy rejects; the BFF answers 409 CONTENT_POLICY_VIOLATION.",
	}));
}

function allowOfflineHubRequests (reason: string): void {
	allowHubConsoleErrors(hubNetworkFailure({error: "ERR_INTERNET_DISCONNECTED", url: HUB_API_URL, reason}));
}

/**
 * Signal for a route hold that forces a race. A hold that never lands would let the regression pass without
 * the interleaving it exists to prove, so waiting for it fails loudly instead of returning silently.
 */
function createHoldSignal (description: string, timeoutMs: number): {markHeld: () => void; pWaitUntilHeld: () => Promise<void>} {
	let markHeld = () => {};
	const held = new Promise<void>(resolve => { markHeld = resolve; });
	return {
		markHeld,
		pWaitUntilHeld: async () => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([
					held,
					new Promise<never>((_resolve, reject) => {
						timer = setTimeout(
							() => reject(new Error(`${description} never held a request within ${timeoutMs}ms, so the race it forces was not exercised.`)),
							timeoutMs,
						);
					}),
				]);
			} finally {
				clearTimeout(timer);
			}
		},
	};
}

/** Resolve once the browser reports `request` finished (any HTTP status) or failed (e.g. cancelled). */
function pWaitForRequestSettled (page: Page, request: Request): Promise<void> {
	return new Promise(resolve => {
		const onSettled = (settled: Request) => {
			if (settled !== request) return;
			page.off("requestfinished", onSettled);
			page.off("requestfailed", onSettled);
			resolve();
		};
		page.on("requestfinished", onSettled);
		page.on("requestfailed", onSettled);
	});
}

export class HubCampaignPage {
	readonly page: Page;
	readonly _characterLeases = new Map<string, {epoch: number; expiresAt: string}>();
	private _deferredCharacterPatchResponse: {
		matcher: (url: URL) => boolean;
		handler: (route: Route) => Promise<void>;
		release: () => void;
		completed: Promise<void>;
		started: boolean;
		committed: boolean;
		responseOk: boolean;
	} | null = null;

	constructor (page: Page) {
		this.page = page;
		watchHubConsoleErrors(page.context());
	}

	async signInSynthetic ({providerSubject, displayName, secret, grantCampaignCreate = true}: {
		providerSubject: string;
		displayName: string;
		secret: string;
		grantCampaignCreate?: boolean;
	}): Promise<HubSession> {
		const response = await this.page.request.post("/auth/__test/session", {
			headers: {"x-hub-test-auth": secret},
			data: {providerSubject, displayName, grantCampaignCreate},
		});
		expect(response.ok()).toBe(true);
		return response.json();
	}

	async signInSyntheticOAuthProvider ({provider, providerSubject, secret, inviteToken}: {
		provider: keyof typeof syntheticOAuthProviderLabels;
		providerSubject: string;
		secret: string;
		inviteToken?: string;
	}): Promise<void> {
		const seeded = await this.page.request.post(`/auth/__test/${provider}/next-subject`, {
			headers: {"x-hub-test-auth": secret},
			data: {subject: providerSubject},
		});
		expect(seeded.ok(), await seeded.text()).toBe(true);
		await this.page.goto(inviteToken
			? `/hub.html?flow=first-access#invite=${encodeURIComponent(inviteToken)}`
			: "/hub.html");
		const signInName = `Sign in with ${syntheticOAuthProviderLabels[provider]}`;
		if (inviteToken) {
			await this.page.getByRole("group", {name: "Sign-in providers"}).getByRole("button", {name: signInName}).click();
		} else {
			await this.page.getByRole("link", {name: signInName}).click();
		}
		await this.page.waitForURL(/\/hub\.html(?:\?.*)?$/);
		await expect(this.page.locator("#hub-signed-in")).toBeVisible();
	}

	async getSession (): Promise<HubSession> {
		const response = await this.page.request.get("/api/session");
		expect(response.ok()).toBe(true);
		const session = await response.json();
		expect(session.signedIn).toBe(true);
		return session;
	}

	async isSignedIn (): Promise<boolean> {
		const response = await this.page.request.get("/api/session");
		expect(response.ok()).toBe(true);
		return (await response.json()).signedIn === true;
	}

	async deleteCharacterViaApi (characterId: string): Promise<void> {
		const response = await this.page.request.delete(`/api/characters/${characterId}`, {
			headers: await this.getMutationHeaders(),
		});
		expect(response.ok()).toBe(true);
	}

	async grantXpViaApi ({campaignId, characterId, amount, reason = null}: {
		campaignId: string;
		characterId: string;
		amount: number;
		reason?: string | null;
	}): Promise<void> {
		const response = await this.page.request.post(`/api/campaigns/${campaignId}/characters/${characterId}/xp-grants`, {
			headers: await this.getMutationHeaders(),
			data: {amount, reason},
		});
		expect(response.ok(), await response.text()).toBe(true);
	}

	private async getMutationHeaders (): Promise<Record<string, string>> {
		const session = await this.getSession();
		const currentUrl = new URL(this.page.url());
		const origin = ["http:", "https:"].includes(currentUrl.protocol)
			? currentUrl.origin
			: (process.env.HUB_E2E_ORIGIN || "https://localhost:8443");
		return {
			origin,
			"x-csrf-token": session.csrfToken,
			"x-hub-protocol-version": "3",
			"idempotency-key": crypto.randomUUID(),
		};
	}

	private async getLeaseReleaseHeaders (): Promise<Record<string, string>> {
		return {
			...await this.getMutationHeaders(),
			"x-hub-protocol-version": "6",
		};
	}

	async gotoHub (): Promise<void> {
		await this.page.goto("/hub.html");
		await expect(this.page.locator("#hub-signed-in")).toBeVisible();
	}

	async holdAccountSessionRendering ({isUnavailable = false}: {isUnavailable?: boolean} = {}): Promise<{blocked: Promise<void>; release: () => void; dispose: () => Promise<void>}> {
		let release = () => {};
		const gate = new Promise<void>(resolve => { release = resolve; });
		let markBlocked = () => {};
		const blocked = new Promise<void>(resolve => { markBlocked = resolve; });
		let inFlight: Promise<void> | null = null;
		const handler = (route: Route) => {
			inFlight = (async () => {
				if (route.request().resourceType() === "fetch") {
					markBlocked();
					await gate;
					if (isUnavailable) {
						await route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "SERVICE_UNAVAILABLE"})});
						return;
					}
				}
				await route.continue();
			})();
			return inFlight;
		};
		if (isUnavailable) {
			allowHubConsoleErrors(hubResourceFailure({
				status: 503,
				url: /\/api\/account\/sessions$/,
				reason: "holdAccountSessionRendering({isUnavailable: true}) fulfills the device-session read with a synthetic 503.",
			}));
		}
		await this.page.route("**/api/account/sessions", handler);
		return {
			blocked,
			release,
			dispose: async () => {
				release();
				await inFlight;
				await this.page.unroute("**/api/account/sessions", handler);
			},
		};
	}

	async expectAccountActionsInitializing (): Promise<void> {
		await expect(this.page.getByRole("button", {name: "Link Google"})).toBeVisible();
		await expect(this.page.getByRole("button", {name: "Delete account", exact: true})).toBeDisabled();
		await expect(this.page.getByRole("button", {name: "Sign out other devices", exact: true})).toBeDisabled();
	}

	async expectAccountActionsReady (): Promise<void> {
		await expect(this.page.getByRole("button", {name: "Delete account", exact: true})).toBeEnabled();
		await expect(this.page.getByRole("button", {name: "Sign out other devices", exact: true})).toBeEnabled();
	}

	async expectAccountInitializationError (): Promise<void> {
		await expect(this.page.locator("#hub-error")).toBeVisible();
		await expect(this.page.locator("#hub-error")).toContainText("temporarily unavailable");
	}

	async expectLightweightSignedOutBoot (): Promise<void> {
		await this._expectLightweightBoot({
			path: "/hub.html",
			readySelector: "#hub-signed-out",
			maxRequests: 25,
			maxLcpMs: 1_500,
		});
	}

	async expectAccessibleResponsiveHub (): Promise<void> {
		await this.page.setViewportSize({width: 390, height: 844});
		await this.page.goto("/hub.html");
		await expect(this.page.locator("#hub-signed-out")).toBeVisible();
		await expect(this.page.locator("main h1")).toHaveText("Campaign Hub");
		await this.page.keyboard.press("Tab");
		const skipLink = this.page.getByRole("link", {name: "Skip to campaign content"});
		await expect(skipLink).toBeFocused();
		await this.page.keyboard.press("Enter");
		await expect(this.page.locator("#main-content")).toBeFocused();
		await this._expectCurrentHubSurfaceAccessible({expectTouchTargets: true});

		await this.page.setViewportSize({width: 844, height: 390});
		await this._expectCurrentHubSurfaceAccessible({expectTouchTargets: true});
		await this.page.setViewportSize({width: 1280, height: 720});
	}

	async expectLightweightCampaignBoot (campaignId: string): Promise<void> {
		await this._expectLightweightBoot({
			path: `/campaign.html?id=${encodeURIComponent(campaignId)}`,
			readySelector: "#campaign-content",
		});
	}

	async expectAccessibleResponsiveCampaign (campaignId: string): Promise<void> {
		await this.page.setViewportSize({width: 390, height: 844});
		await this.gotoCampaign(campaignId);
		await expect(this.page.locator("main h1")).toHaveText("Campaign Hub");
		await this._expectCurrentHubSurfaceAccessible();
		const mobileOrder = await this.page.evaluate(() => [
			"campaign-inbox-panel",
			"campaign-manifest-panel",
			"campaign-activity-panel",
			"campaign-workbench",
		].map(id => Math.round(document.getElementById(id)!.getBoundingClientRect().top)));
		expect(mobileOrder).toEqual([...mobileOrder].sort((a, b) => a - b));
		await this.page.setViewportSize({width: 844, height: 390});
		await this._expectCurrentHubSurfaceAccessible();
		await this.page.setViewportSize({width: 1280, height: 720});
		const desktopPlacement = await this.page.evaluate(() => {
			const manifest = document.getElementById("campaign-manifest-panel")!.getBoundingClientRect();
			const attention = document.getElementById("campaign-inbox-panel")!.getBoundingClientRect();
			const activity = document.getElementById("campaign-activity-panel")!.getBoundingClientRect();
			return {
				isAttentionRail: attention.left >= manifest.right - 1,
				isActivityAfterBrief: activity.top >= manifest.bottom - 1,
			};
		});
		expect(desktopPlacement).toEqual({isAttentionRail: true, isActivityAfterBrief: true});
	}

	async expectRoleAdaptiveCampaignOverview ({
		campaignId,
		role,
		primaryAction,
		characterName,
		campaignStatus = "active",
	}: {
		campaignId: string;
		role: "dm" | "co_dm" | "player" | "spectator";
		primaryAction: CampaignPrimaryAction;
		characterName?: string;
		campaignStatus?: "active" | "archived";
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await expect(this.page.locator("#campaign-content")).toHaveAttribute("data-campaign-role", role);
		await expect(this.page.locator("#campaign-status")).toContainText(new RegExp(campaignStatus, "i"));
		await expect(this.page.locator("#campaign-manifest-panel")).toBeVisible();
		if (campaignStatus === "active") {
			await expect(this.page.locator("#campaign-inbox-panel")).toBeVisible();
			await expect(this.page.locator("#campaign-attention-summary")).toHaveText(/request/);
		} else await expect(this.page.locator("#campaign-inbox-panel")).toBeHidden();

		await this.expectCampaignPrimaryAction({primaryAction, characterName});

		const workbench = this.page.locator("#campaign-workbench");
		if (primaryAction === "read-only") {
			await expect(workbench).toBeHidden();
			return;
		}
		await expect(workbench).not.toHaveAttribute("open", "");
		const summary = workbench.locator(":scope > summary");
		await expect(summary).toBeVisible();
		await summary.scrollIntoViewIfNeeded();
		await summary.focus();
		await expect(summary).toBeFocused();
		await summary.press("Enter");
		await expect(workbench).toHaveJSProperty("open", true);
		await summary.press("Enter");
		await expect(workbench).toHaveJSProperty("open", false);
	}

	async expectCampaignPrimaryAction ({
		primaryAction,
		characterName,
	}: {
		primaryAction: CampaignPrimaryAction;
		characterName?: string;
	}): Promise<void> {
		const primarySelectors: Record<CampaignPrimaryAction, string> = {
			dm: "#campaign-open-dm-screen",
			character: "#campaign-open-primary-character",
			"character-setup": "#campaign-open-character-setup",
			"character-choice": "#campaign-open-character-setup",
			"read-only": "#campaign-primary-readonly",
		};
		await expect(this.page.locator(primarySelectors[primaryAction])).toBeVisible({timeout: 15_000});
		const visiblePrimaryCount = await this.page.locator(Object.values(primarySelectors).join(", ")).evaluateAll(elements =>
			elements.filter(element => (element as HTMLElement).getClientRects().length > 0).length,
		);
		expect(visiblePrimaryCount).toBe(1);
		if (primaryAction === "character") {
			if (characterName) await expect(this.page.locator(primarySelectors.character)).toContainText(characterName);
			await expect(this.page.locator(primarySelectors.character)).toHaveAttribute("href", /charactersheet\.html\?id=/);
		}
		if (primaryAction === "character-setup") {
			const setup = this.page.locator(primarySelectors["character-setup"]);
			const campaignId = new URL(this.page.url()).searchParams.get("id")!;
			const createHref = `charactersheet.html?hubCampaign=${encodeURIComponent(campaignId)}&hubAction=create`;
			await expect(setup).toHaveText("Create character in this campaign");
			await expect(setup).toHaveAttribute("href", createHref);
			await expect(this.page.locator("#campaign-create-character")).toBeVisible();
			await expect(this.page.locator("#campaign-create-character")).toHaveAttribute("href", createHref);
			await expect(this.page.locator("#campaign-bring-existing")).not.toHaveAttribute("open", "");
		}
		if (primaryAction === "read-only") await expect(this.page.locator("#campaign-create-character")).toBeHidden();
		if (primaryAction === "character-choice") {
			const chooser = this.page.locator(primarySelectors["character-choice"]);
			await expect(chooser).toHaveText("Choose a character");
			await expect(chooser).toHaveAttribute("href", "#campaign-character-list");
			await chooser.click();
			await expect(this.page.locator("#campaign-character-list")).toBeFocused();
		}
	}

	async expectOfflineReconnectPosture (campaignId: string): Promise<void> {
		await this.gotoCampaign(campaignId);
		const campaignName = await this.page.locator("#campaign-name").textContent();
		try {
			allowOfflineHubRequests("expectOfflineReconnectPosture takes the campaign page offline on purpose.");
			await this.page.context().setOffline(true);
			await expect(this.page.locator("#campaign-connection-status")).toHaveText("Offline · shown data may be stale");
			await expect(this.page.locator("#hub-error")).toContainText("changes cannot be saved until the connection returns");
			await expect(this.page.locator("#campaign-name")).toHaveText(campaignName || "");
		} finally {
			await this.page.context().setOffline(false);
		}
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Back online · reload to refresh");
		const reload = this.page.locator("#hub-error").getByRole("button", {name: "Reload campaign"});
		await expect(reload).toBeVisible();
		await reload.click();
		await expect(this.page.locator("#campaign-connection-status")).toHaveText(/(?:Campaign data|Live updates) connected/);
	}

	async expectProviderLabelsConcealedAndRefetched ({
		displayName,
		labels,
	}: {
		displayName: string;
		labels: string[];
	}): Promise<void> {
		const labelDisclosure = this._getMemberProviderLabelDisclosure(displayName);
		try {
			await this.page.context().setOffline(true);
			await expect(labelDisclosure).toHaveCount(0);
			await expect(this.page.locator("#campaign-connection-status")).toHaveText("Offline · shown data may be stale");
		} finally {
			await this.page.context().setOffline(false);
		}
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Back online · reload to refresh");
		const reload = this.page.locator("#hub-error").getByRole("button", {name: "Reload campaign"});
		await expect(reload).toBeVisible();
		await reload.click();
		await expect(this.page.locator("#campaign-content")).toBeVisible();
		await this.expectMemberProviderLabels({displayName, labels});
	}

	private async _expectCurrentHubSurfaceAccessible ({expectTouchTargets = false}: {expectTouchTargets?: boolean} = {}): Promise<void> {
		const audit = await this.page.evaluate(expectTouchTargets_ => {
			const isVisible = (element: HTMLElement) => {
				const style = getComputedStyle(element);
				return element.getClientRects().length > 0
					&& style.visibility !== "hidden"
					&& style.display !== "none";
			};
			const getAccessibleName = (element: HTMLElement) => {
				const labelledBy = element.getAttribute("aria-labelledby")
					?.split(/\s+/g)
					.map(id => document.getElementById(id)?.textContent?.trim() || "")
					.filter(Boolean)
					.join(" ");
				const labels = "labels" in element
					? [...((element as HTMLInputElement).labels || [])].map(label => label.textContent?.trim() || "").filter(Boolean).join(" ")
					: "";
				return element.getAttribute("aria-label")?.trim()
					|| labelledBy
					|| labels
					|| element.textContent?.trim()
					|| element.getAttribute("title")?.trim()
					|| element.getAttribute("placeholder")?.trim()
					|| "";
			};
			const controls = [...document.querySelectorAll<HTMLElement>("a[href], button, input:not([type='hidden']), select, textarea")]
				.filter(isVisible);
			const unlabeled = controls
				.filter(element => !getAccessibleName(element))
				.map(element => `${element.tagName.toLowerCase()}#${element.id || "(no-id)"}`);
			const undersized = expectTouchTargets_
				? controls
					.filter(element => {
						const rect = element.getBoundingClientRect();
						return rect.width < 44 || rect.height < 44;
					})
					.map(element => `${element.tagName.toLowerCase()}#${element.id || "(no-id)"}`)
				: [];
			return {
				clientWidth: document.documentElement.clientWidth,
				scrollWidth: document.documentElement.scrollWidth,
				unlabeled,
				undersized,
			};
		}, expectTouchTargets);
		expect(audit.scrollWidth, "Hub surface should reflow without horizontal overflow").toBeLessThanOrEqual(audit.clientWidth);
		expect(audit.unlabeled, "Hub-owned controls should have accessible names").toEqual([]);
		expect(audit.undersized, "Hub entry controls should have 44px touch targets").toEqual([]);
	}

	private async _expectLightweightBoot ({path, readySelector, maxRequests = null, maxLcpMs = null}: {path: string; readySelector: string; maxRequests?: number | null; maxLcpMs?: number | null}): Promise<void> {
		await this.page.addInitScript(() => {
			(window as any).__hubLargestContentfulPaint = 0;
			new PerformanceObserver(entries => {
				for (const entry of entries.getEntries()) (window as any).__hubLargestContentfulPaint = entry.startTime;
			}).observe({type: "largest-contentful-paint", buffered: true});
		});
		const requests: string[] = [];
		const onRequest = (request: Request) => requests.push(request.url());
		this.page.on("request", onRequest);
		try {
			await this.page.goto(path);
			await expect(this.page.locator(readySelector)).toBeVisible({timeout: 30_000});
			await this.page.waitForLoadState("networkidle");
		} finally {
			this.page.off("request", onRequest);
		}

		const pageOrigin = new URL(this.page.url()).origin;
		const networkUrls = requests.map(url => new URL(url)).filter(url => ["http:", "https:"].includes(url.protocol));
		expect(networkUrls.filter(url => url.origin !== pageOrigin), `${path} should not make third-party requests`).toEqual([]);
		expect(networkUrls.filter(url => /^\/(?:data|fonts|homebrew|prerelease|search)\//.test(url.pathname)), `${path} should not load the general data graph`).toEqual([]);
		if (maxRequests != null) {
			const requestPaths = networkUrls.map(url => `${url.pathname}${url.search}`);
			expect(networkUrls.length, `${path} initial request budget:\n${requestPaths.join("\n")}`).toBeLessThanOrEqual(maxRequests);
		}
		if (maxLcpMs != null) {
			const lcpMs = await this.page.evaluate(() => (window as any).__hubLargestContentfulPaint);
			expect(lcpMs, `${path} should report an LCP entry`).toBeGreaterThan(0);
			expect(lcpMs, `${path} unthrottled LCP budget`).toBeLessThanOrEqual(maxLcpMs);
		}
	}

	async expectOrdinaryReadLatency (maxP95Ms = 300): Promise<void> {
		const durations = [];
		for (let i = 0; i < 10; ++i) {
			const startedAt = performance.now();
			const response = await this.page.request.get("/api/session");
			expect(response.ok()).toBe(true);
			durations.push(performance.now() - startedAt);
		}
		durations.sort((a, b) => a - b);
		const p95 = durations[Math.ceil(durations.length * 0.95) - 1];
		expect(p95, "ordinary API read p95 budget").toBeLessThanOrEqual(maxP95Ms);
	}

	async expectReleaseAssets (): Promise<void> {
		for (const {path, contentType} of [
			{path: "/hub.html", contentType: "text/html"},
			{path: "/favicon.ico", contentType: "image/"},
			{path: "/thelemar_symbol_wip_2_icon.ico", contentType: "image/"},
			{path: "/manifest.webmanifest", contentType: "application/manifest+json"},
			{path: "/sw.js", contentType: "javascript"},
			{path: "/sw-injector.js", contentType: "javascript"},
		]) {
			const response = await this.page.request.head(path);
			expect(response.ok(), `${path} should be present in the release image`).toBe(true);
			expect(response.headers()["content-type"]).toContain(contentType);
			expect(response.headers()["cache-control"]).toBe("public, max-age=0, must-revalidate");
		}
	}

	async createCampaign (name: string): Promise<string> {
		await this.gotoHub();
		await expect(
			this.page.locator("#hub-campaign-list .hub-campaign-row, #hub-campaign-empty:not(.ve-hidden)").first(),
		).toBeVisible();
		await this.page.locator("#hub-campaign-name").fill(name);
		const submit = this.page.locator("#hub-create-submit");
		for (let attempt = 0; attempt < 2; ++attempt) {
			const responsePromise = this.page.waitForResponse(response =>
				response.request().method() === "POST"
				&& new URL(response.url()).pathname === "/api/campaigns",
			);
			await submit.click();
			const response = await responsePromise;
			if (response.status() === 201) break;
			if (response.status() !== 429 || attempt === 1) {
				throw new Error(`Campaign creation failed with HTTP ${response.status()}.`);
			}
			allowHubConsoleErrors(hubResourceFailure({
				status: 429,
				url: /\/api\/campaigns$/,
				reason: "The suite creates many campaigns quickly; createCampaign absorbs the server's creation rate limit by waiting Retry-After and resubmitting.",
			}));
			const retryAfterSeconds = Number(response.headers()["retry-after"]);
			if (!Number.isInteger(retryAfterSeconds) || retryAfterSeconds < 1 || retryAfterSeconds > 60) {
				throw new Error(`Campaign creation returned an invalid Retry-After value: ${response.headers()["retry-after"] || "<missing>"}.`);
			}
			await expect(submit).toBeEnabled();
			await this.page.waitForTimeout(retryAfterSeconds * 1_000 + 250);
		}
		await this.page.waitForURL(/campaign\.html\?id=/);
		const campaignId = new URL(this.page.url()).searchParams.get("id")!;
		await expect(this.page.locator("#campaign-content")).toBeVisible({timeout: 30_000});
		await this.waitForSelectedCampaign(campaignId);
		return campaignId;
	}

	/** `extraRules` adds optional schema-1 keys, e.g. DEC-TARGET-POLICY's legacy `peerTargeting: false`. */
	async publishDefaultCampaignRulesViaApi (campaignId: string, extraRules: Record<string, unknown> = {}): Promise<string> {
		const created = await this.page.request.post(
			`/api/campaigns/${encodeURIComponent(campaignId)}/rules-versions`,
			{
				headers: await this.getMutationHeaders(),
				data: {
					rules: {
						enableTgtt: true,
						exhaustionRules: "thelemar",
						thelemar_carryWeight: true,
						thelemar_encumbranceTiers: true,
						thelemar_jumping: true,
						thelemar_linguisticsBonus: true,
						thelemar_criticalRolls: true,
						...extraRules,
					},
				},
			},
		);
		expect(created.ok(), await created.text()).toBe(true);
		const rulesVersionId = (await created.json()).rulesVersion.id as string;
		const activated = await this.page.request.post(
			`/api/campaigns/${encodeURIComponent(campaignId)}/rules-versions/${encodeURIComponent(rulesVersionId)}/activate`,
			{headers: await this.getMutationHeaders()},
		);
		expect(activated.ok(), await activated.text()).toBe(true);
		return rulesVersionId;
	}

	async getCampaignContext (campaignId: string): Promise<any> {
		const response = await this.page.request.get(
			`/api/campaigns/${encodeURIComponent(campaignId)}/context`,
		);
		expect(response.ok(), await response.text()).toBe(true);
		return (await response.json()).context;
	}

	async gotoCampaign (campaignId: string): Promise<void> {
		await this.page.goto(`/campaign.html?id=${encodeURIComponent(campaignId)}`);
		await expect(this.page.locator("#campaign-content")).toBeVisible({timeout: 30_000});
	}

	async holdMemberProjectionResponses ({campaignId}: {campaignId: string}): Promise<HeldMemberProjectionResponses> {
		let releaseGate!: () => void;
		const gate = new Promise<void>(resolve => { releaseGate = resolve; });
		let capturedCount = 0;
		const pending = new Set<Promise<void>>();
		const membersPath = `**/api/campaigns/${encodeURIComponent(campaignId)}/members`;
		const handleRoute = (route: Route): Promise<void> => {
			const operation = (async () => {
				const response = await route.fetch();
				capturedCount++;
				await gate;
				await route.fulfill({response});
			})();
			pending.add(operation);
			operation.then(
				() => pending.delete(operation),
				() => pending.delete(operation),
			);
			return operation;
		};
		await this.page.route(membersPath, handleRoute);
		return {
			waitForCapturedCount: async count => {
				await expect.poll(() => capturedCount).toBeGreaterThanOrEqual(count);
				return capturedCount;
			},
			release: () => releaseGate(),
			dispose: async () => {
				releaseGate();
				await this.page.unroute(membersPath, handleRoute);
				await Promise.all([...pending]);
			},
		};
	}

	async observeProviderLabelDisclosureInsertions (): Promise<ProviderLabelInsertionObserver> {
		const observer = await this.page.evaluateHandle(() => {
			let count = 0;
			const containsDisclosure = (node: Node): boolean => {
				if (!(node instanceof Element)) return false;
				return node.matches("[data-provider-label-disclosure]")
					|| !!node.querySelector("[data-provider-label-disclosure]");
			};
			const mutationObserver = new MutationObserver(records => {
				for (const record of records) {
					for (const node of record.addedNodes) {
						if (containsDisclosure(node)) count++;
					}
				}
			});
			mutationObserver.observe(document.documentElement, {childList: true, subtree: true});
			return {
				getInsertionCount: () => count,
				disconnect: () => mutationObserver.disconnect(),
			};
		});
		return {
			getInsertionCount: () => observer.evaluate(current => current.getInsertionCount()),
			dispose: async () => {
				await observer.evaluate(current => current.disconnect());
				await observer.dispose();
			},
		};
	}

	async routeCampaignRealtime (): Promise<RoutedCampaignRealtime> {
		let activeRoute: WebSocketRoute | null = null;
		let pendingReconnect: WebSocketRoute | null = null;
		let isReconnectPaused = false;
		let resolveConnected!: () => void;
		let resolvePausedReconnect!: () => void;
		const connected = new Promise<void>(resolve => { resolveConnected = resolve; });
		const pausedReconnect = new Promise<void>(resolve => { resolvePausedReconnect = resolve; });
		const connect = (route: WebSocketRoute) => {
			activeRoute = route;
			route.connectToServer();
			resolveConnected();
		};
		await this.page.routeWebSocket(/\/ws\/campaign\//, route => {
			if (isReconnectPaused) {
				pendingReconnect = route;
				resolvePausedReconnect();
				return;
			}
			connect(route);
		});
		return {
			connected,
			disconnectAndPauseReconnects: async () => {
				isReconnectPaused = true;
				if (!activeRoute) throw new Error("Campaign realtime socket was not connected.");
				await activeRoute.close({code: 4001, reason: "Synthetic socket interruption"});
				activeRoute = null;
			},
			resumeReconnects: async () => {
				if (!pendingReconnect) await pausedReconnect;
				isReconnectPaused = false;
				if (!pendingReconnect) throw new Error("No campaign realtime reconnect is waiting.");
				const route = pendingReconnect;
				pendingReconnect = null;
				connect(route);
			},
		};
	}

	async expectCampaignRealtimeLive (): Promise<void> {
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates connected");
	}

	async expectCampaignRealtimeReconnectingOnline (): Promise<void> {
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates reconnecting");
		await this.expectBrowserOnline();
	}

	async expectBrowserOnline (): Promise<void> {
		await expect.poll(() => this.page.evaluate(() => navigator.onLine)).toBe(true);
	}

	async getMemberProjectionApplicationGeneration (): Promise<number> {
		return this.page.locator("#campaign-content").evaluate(element =>
			Number((element as HTMLElement).dataset.memberProjectionApplication || 0),
		);
	}

	async waitForMemberProjectionApplicationAfter (generation: number): Promise<number> {
		await expect.poll(() => this.getMemberProjectionApplicationGeneration()).toBeGreaterThan(generation);
		return this.getMemberProjectionApplicationGeneration();
	}

	private async openCampaignDisclosure (name: string): Promise<void> {
		const disclosure = this.page.locator(".hub-disclosure").filter({
			has: this.page.locator(":scope > summary").filter({hasText: name}),
		});
		if (!await disclosure.evaluate(element => (element as HTMLDetailsElement).open)) {
			await disclosure.scrollIntoViewIfNeeded();
			await disclosure.locator(":scope > summary").click({force: true});
			await expect(disclosure).toHaveAttribute("open", "");
		}
	}

	async openPeopleAndInvitations (): Promise<void> {
		await this.openCampaignDisclosure("People and invitations");
		await expect(this.page.locator("#campaign-member-list")).toBeVisible();
	}

	async expectCampaignRole (role: string): Promise<void> {
		await expect(this.page.locator("#campaign-role")).toHaveText(role);
	}

	async expectMemberProviderLabels ({displayName, labels}: {displayName: string; labels: string[]}): Promise<void> {
		await this.openPeopleAndInvitations();
		const disclosure = this._getMemberProviderLabelDisclosure(displayName);
		if (!labels.length) {
			await expect(disclosure).toHaveCount(0);
			return;
		}
		await expect(disclosure).toHaveText(`Sign-in providers: ${labels.join(", ")}`);
	}

	async expectOwnProviderLabelConsent (enabled: boolean): Promise<void> {
		await this.openPeopleAndInvitations();
		const session = await this.getSession();
		const checkbox = this._getCampaignMemberRow(session.account.displayName).locator(".hub-provider-consent__checkbox");
		await expect(checkbox).toBeChecked({checked: enabled});
	}

	async setOwnProviderLabelConsent ({enabled}: {enabled: boolean}): Promise<void> {
		await this.openPeopleAndInvitations();
		const session = await this.getSession();
		const checkbox = this._getCampaignMemberRow(session.account.displayName).locator(".hub-provider-consent__checkbox");
		await expect(checkbox).toHaveCount(1);
		if (enabled) await checkbox.check();
		else await checkbox.uncheck();
		await expect(checkbox).toBeEnabled();
		await expect(checkbox).toBeChecked({checked: enabled});
	}

	async changeMemberRoleFromUi ({
		displayName,
		role,
	}: {
		displayName: string;
		role: "co_dm" | "player" | "spectator";
	}): Promise<void> {
		await this.openPeopleAndInvitations();
		const select = this._getCampaignMemberRow(displayName).locator("select");
		await select.selectOption(role);
		await expect(select).toBeEnabled();
		await expect(select).toHaveValue(role);
	}

	private _getCampaignMemberRow (displayName: string): Locator {
		return this.page.locator("#campaign-member-list .hub-data-row").filter({hasText: displayName});
	}

	private _getMemberProviderLabelDisclosure (displayName: string): Locator {
		return this._getCampaignMemberRow(displayName).locator("[data-provider-label-disclosure]");
	}

	async openCampaignWorkbench (): Promise<void> {
		const disclosure = this.page.locator("#campaign-workbench");
		if (!await disclosure.evaluate(element => (element as HTMLDetailsElement).open)) {
			await disclosure.evaluate(element => {
				(element.querySelector(":scope > summary") as HTMLElement).click();
			});
			await expect(disclosure).toHaveAttribute("open", "");
		}
	}

	async createInvite (campaignId: string, role = "player"): Promise<string> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("People and invitations");
		await this.page.locator("#campaign-invite-role").selectOption(role);
		await this.page.locator("#campaign-invite-form button[type='submit']").click();
		const output = this.page.locator("#campaign-invite-output");
		await expect(output).not.toHaveValue("");
		return output.inputValue();
	}

	async expectRulesPolicySelectionJourney (campaignId: string): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("Campaign rules");
		const manager = this.page.locator("#campaign-rules-policy-manager");
		await expect(manager).toBeVisible();
		await expect(this.page.locator("#campaign-rules-policy-loading")).toBeHidden();
		await expect(this.page.locator("#campaign-rules-form")).toBeHidden();
		// The editor renders exactly the served catalog-2 contract: catalog 1, the DEC-TARGET-POLICY peer-targeting
		// switch (always offered), and ADR 0021's stash opt-in (offered because the E2E Hub enables self-service
		// withdrawals). Pin the ids so a dropped, duplicated, or flag-leaked rule fails here.
		const catalogResponse = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
		expect(catalogResponse.ok(), await catalogResponse.text()).toBe(true);
		const {catalog} = await catalogResponse.json();
		expect(catalog.catalogVersion).toBe(2);
		expect(catalog.rules.map((rule: any) => rule.id)).toEqual(E2E_CAMPAIGN_RULES_CATALOG_IDS);
		const rows = this.page.locator("#campaign-rules-list .hub-rule-row");
		await expect(rows).toHaveCount(E2E_CAMPAIGN_RULES_CATALOG_IDS.length);
		expect(await rows.evaluateAll(elements => elements.map(element => element.getAttribute("data-rule-id"))))
			.toEqual(E2E_CAMPAIGN_RULES_CATALOG_IDS);
		const enforcedCount = catalog.rules.filter((rule: any) => rule.supportLabel === "Enforced").length;
		const advisoryCount = catalog.rules.filter((rule: any) => rule.supportLabel === "Advisory").length;
		expect([enforcedCount, advisoryCount]).toEqual([7, 5]);
		await expect(this.page.locator("#campaign-rules-list .hub-rule-status--enforced")).toHaveCount(enforcedCount);
		await expect(this.page.locator(".hub-rule-status--planned")).toHaveCount(0);
		await expect(manager).toContainText("Enforced");
		await expect(this.page.locator("#campaign-rules-list .hub-rule-status--advisory")).toHaveCount(advisoryCount);

		const search = this.page.locator("#campaign-rules-search");
		await search.fill("jumping");
		await expect(this.page.locator("#campaign-rules-list .hub-rule-row")).toHaveCount(1);
		await search.fill("no matching campaign rule");
		await expect(this.page.locator("#campaign-rules-empty")).toBeVisible();
		await search.fill("");
		await this.page.locator("#campaign-rules-support").selectOption("advisory");
		await expect(this.page.locator("#campaign-rules-list .hub-rule-row")).toHaveCount(advisoryCount);
		await this.page.locator("#campaign-rules-support").selectOption("all");

		const jumping = this.page.locator("[data-campaign-rule-control='tgtt.jumping']");
		await jumping.uncheck();
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("Thelemar jumping");
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("On to Off");

		await this.page.setViewportSize({width: 390, height: 844});
		const mobileAudit = await manager.evaluate(element => {
			const rect = element.getBoundingClientRect();
			const labels = [...element.querySelectorAll<HTMLElement>(".hub-rule-row__control .hub-setting")];
			return {
				right: Math.ceil(rect.right),
				viewportWidth: document.documentElement.clientWidth,
				labelHeights: labels.map(label => Math.round(label.getBoundingClientRect().height)),
			};
		});
		expect(mobileAudit.right).toBeLessThanOrEqual(mobileAudit.viewportWidth);
		expect(mobileAudit.labelHeights.every(height => height >= 44)).toBe(true);
		await search.focus();
		await expect(search).toBeFocused();
		await this.page.setViewportSize({width: 1280, height: 720});

		await this.page.locator("#campaign-rules-activate").click();
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText("Version 1 is active");
		await expect(this.page.locator("#campaign-policy-summary")).toContainText("Thelemar jumping");
		await expect(this.page.locator("#campaign-policy-summary")).toContainText("Off · Advisory");

		await this.page.locator("[data-campaign-rule-control='tgtt.critical-rolls']").uncheck();
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("Thelemar critical rolls");
		allowOfflineHubRequests("expectRulesPolicySelectionJourney takes the rules editor offline on purpose.");
		await this.page.context().setOffline(true);
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText("Offline");
		await expect(this.page.locator("#campaign-rules-activate")).toBeDisabled();
		await this.page.context().setOffline(false);
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText("Back online");
		await expect(this.page.locator("#campaign-rules-activate")).toBeDisabled();
		await this.page.reload();
		await expect(this.page.locator("#campaign-content")).toBeVisible();
		await this.openCampaignDisclosure("Campaign rules");
		await expect(manager).toBeVisible();

		const managementResponse = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
		expect(managementResponse.ok()).toBe(true);
		const managementBody = await managementResponse.json();
		const active = managementBody.management.versions.find((version: any) => version.id === managementBody.management.activeRulesVersionId);
		const externalPolicy = structuredClone(active.policy);
		externalPolicy.rules.find((rule: any) => rule.id === "tgtt.linguistics-bonus").parameters.enabled = false;
		const externalPublish = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`, {
			headers: await this.getMutationHeaders(),
			data: {policy: externalPolicy, expectedActiveRulesVersionId: active.id},
		});
		expect(externalPublish.status()).toBe(201);
		allowHubConsoleErrors(hubResourceFailure({
			status: 409,
			url: getCampaignApiUrl(campaignId, "/rules-policy"),
			reason: "expectRulesPolicySelectionJourney publishes an external rules version first, so activating the stale draft is refused with 409.",
		}));

		await this.page.locator("[data-campaign-rule-control='tgtt.critical-rolls']").uncheck();
		await this.page.locator("#campaign-rules-activate").click();
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText("Your draft is preserved");
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("Thelemar critical rolls");

		await this.page.reload();
		await expect(this.page.locator("#campaign-content")).toBeVisible();
		await this.openCampaignDisclosure("Campaign rules");
		await expect(manager).toBeVisible();
		await expect(this.page.locator("#campaign-rules-history")).toBeEnabled();
		const versionOneValue = await this.page.locator("#campaign-rules-history option", {hasText: "Version 1"}).getAttribute("value");
		expect(versionOneValue).toBeTruthy();
		await this.page.locator("#campaign-rules-history").selectOption(versionOneValue!);
		await expect(this.page.locator("#campaign-rules-rollback-review")).toContainText("Linguistics bonus");
		await this.page.locator("#campaign-rules-rollback").click();
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText("Version 1 is active again");
	}

	/** ADR 0021: the DM opts the campaign in or out of self-service stash withdrawals through the rules editor. */
	async setStashSelfServiceWithdrawals ({campaignId, isEnabled}: {campaignId: string; isEnabled: boolean}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("Campaign rules");
		await expect(this.page.locator("#campaign-rules-policy-manager")).toBeVisible();
		await expect(this.page.locator("#campaign-rules-policy-loading")).toBeHidden();
		const control = this.page.locator("[data-campaign-rule-control='inventory.stash.self-service-withdrawals']");
		await expect(control).toBeVisible();
		await control.setChecked(isEnabled);
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("Self-service stash withdrawals");
		await this.page.locator("#campaign-rules-activate").click();
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText(/Version \d+ is active/);
	}

	/** DEC-TARGET-POLICY: the DM turns campaign peer targeting On or Off through the rules editor and activates it. */
	async setPeerTargeting ({campaignId, isEnabled}: {campaignId: string; isEnabled: boolean}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("Campaign rules");
		await expect(this.page.locator("#campaign-rules-policy-manager")).toBeVisible();
		await expect(this.page.locator("#campaign-rules-policy-loading")).toBeHidden();
		const control = this.page.locator("[data-campaign-rule-control='peer-targeting.enabled']");
		await expect(control).toBeVisible();
		await control.setChecked(isEnabled);
		await expect(this.page.locator("#campaign-rules-review-list")).toContainText("Peer targeting");
		await this.page.locator("#campaign-rules-activate").click();
		await expect(this.page.locator("#campaign-rules-policy-status")).toContainText(/Version \d+ is active/);
		// The public summary lists the switch only while it differs from its default (On).
		const row = this.page.locator("#campaign-policy-summary-list .hub-policy-summary__item").filter({
			has: this.page.locator("dt", {hasText: /^Peer targeting$/}),
		});
		if (isEnabled) await expect(row).toHaveCount(0);
		else await expect(row.locator("dd")).toHaveText("Off · Enforced");
	}

	/** The DM/co-DM management view of the active rules version, including its stored policy catalog. */
	async getActiveRulesPolicyVersion (campaignId: string): Promise<{id: string; schemaVersion: number; catalogVersion: number; policy: any}> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
		expect(response.ok(), await response.text()).toBe(true);
		const {management} = await response.json();
		const active = management.versions.find((version: any) => version.id === management.activeRulesVersionId);
		expect(active).toBeTruthy();
		return active;
	}

	async expectCharacterCreateRejectedByContentPolicy ({campaignId, race}: {
		campaignId: string;
		race: {name: string; source: string};
	}): Promise<void> {
		const response = await this.page.request.post("/api/characters", {
			headers: await this.getMutationHeaders(),
			data: {
				clientImportId: `e2e-content-${crypto.randomUUID()}`,
				campaignId,
				schemaVersion: 1,
				data: {
					name: "Rejected Content Character",
					abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
					race,
					classes: [{name: "Fighter", source: "PHB", level: 1}],
					hp: {current: 12, max: 12, temp: 0},
					inventory: [],
				},
			},
		});
		expect(response.status(), await response.text()).toBe(409);
		expect((await response.json()).error).toBe("CONTENT_POLICY_VIOLATION");
	}

	/** Open the Campaign content panel and wait until its version history has loaded. */
	async openCampaignContent (campaignId: string): Promise<Locator> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("Campaign content");
		const panel = this.page.locator("#campaign-homebrew");
		await expect(panel).toHaveJSProperty("open", true);
		await expect(this.page.locator("#campaign-content-status")).toHaveText("", {timeout: 30_000});
		await expect(this.page.locator("#campaign-content-site-count")).not.toHaveText("Loading...");
		return panel;
	}

	async uploadCampaignBrewFile ({filename, body}: {filename: string; body: unknown}): Promise<void> {
		await this.page.locator("#campaign-brew-file").setInputFiles({
			name: filename,
			mimeType: "application/json",
			buffer: Buffer.from(JSON.stringify(body)),
		});
		await this.page.locator("#campaign-brew-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-brew-form-status")).toHaveText("Campaign homebrew published.", {timeout: 30_000});
	}

	/**
	 * Upload a campaign homebrew file while another DM changes campaign homebrew between this page's create and
	 * activate requests, then expect the stale-activation message. The race is forced at the network boundary so the
	 * activation carries the active version this page composed against.
	 */
	async uploadCampaignBrewFileRacingActivation ({filename, body, fnChangeBeforeActivate, expectedText}: {
		filename: string;
		body: unknown;
		fnChangeBeforeActivate: () => Promise<void>;
		expectedText: string;
	}): Promise<void> {
		await this.page.route("**/api/campaigns/*/brew-versions/*/activate", async route => {
			await fnChangeBeforeActivate();
			await route.continue();
		}, {times: 1});
		await this.page.locator("#campaign-brew-file").setInputFiles({
			name: filename,
			mimeType: "application/json",
			buffer: Buffer.from(JSON.stringify(body)),
		});
		await this.page.locator("#campaign-brew-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-brew-form-status")).toContainText(expectedText, {timeout: 30_000});
	}

	async getActiveCampaignBrewVersionIdViaApi (campaignId: string): Promise<string | null> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions`);
		expect(response.ok()).toBe(true);
		return (await response.json()).activeBrewBundleVersionId;
	}

	async removeCampaignHomebrewViaApi ({campaignId, expectedBrewBundleVersionId}: {
		campaignId: string;
		expectedBrewBundleVersionId: string;
	}): Promise<void> {
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/brew-versions/deactivate`, {
			headers: await this.getMutationHeaders(),
			data: {expectedBrewBundleVersionId},
		});
		expect(response.ok()).toBe(true);
	}

	async expectCampaignContentBrew ({status, sources, versions}: {
		status: string | RegExp;
		sources: string[];
		versions: string[];
	}): Promise<void> {
		await expect(this.page.locator("#campaign-content-brew-status")).toHaveText(status, {timeout: 30_000});
		const sourceList = this.page.locator("#campaign-content-brew-sources");
		if (sources.length) await expect(sourceList.locator("li")).toHaveText(sources);
		else await expect(sourceList).toBeHidden();
		await expect(this.page.locator("#campaign-content-versions .hub-content-version > .hub-data-row__main > span:first-child"))
			.toHaveText(versions);
	}

	async expectCampaignContentReadOnly (): Promise<void> {
		await expect(this.page.locator("#campaign-content-manage")).toBeHidden();
		await expect(this.page.locator("#campaign-content-remove")).toBeHidden();
		await expect(this.page.locator("#campaign-content-versions button")).toHaveCount(0);
		await expect(this.page.locator("#campaign-content-player-note")).toBeVisible();
		await expect(this.page.locator("#campaign-brew-form")).toBeHidden();
	}

	async removeCampaignHomebrew (): Promise<void> {
		this.page.once("dialog", dialog => {
			expect(dialog.message()).toContain("Remove campaign homebrew?");
			void dialog.accept();
		});
		await this.page.locator("#campaign-content-remove").click();
		await expect(this.page.locator("#campaign-content-action-status"))
			.toHaveText("Campaign homebrew removed. Previous versions can be activated again.", {timeout: 30_000});
	}

	async activateCampaignBrewVersion (version: number): Promise<void> {
		await this.page.getByRole("button", {name: `Activate campaign homebrew version ${version}`}).click();
		await expect(this.page.locator("#campaign-content-action-status"))
			.toHaveText(`Version ${version} is now the campaign homebrew.`, {timeout: 30_000});
	}

	/** Seed personal browser homebrew (the site's BrewUtil storage) through the site's own storage layer. */
	async seedBrowserHomebrew (docs: Array<{head: Record<string, unknown>; body: Record<string, unknown>}>): Promise<void> {
		await this.page.goto("/charactersheet.html?local=1");
		await waitForToolsLoaded(this.page);
		await this.page.evaluate(async stored => (window as any).StorageUtil.pSet("HOMEBREW_2_STORAGE", stored), docs);
	}

	async getBrowserHomebrew (): Promise<unknown> {
		await this.page.goto("/charactersheet.html?local=1");
		await waitForToolsLoaded(this.page);
		return this.page.evaluate(async () => (window as any).StorageUtil.pGet("HOMEBREW_2_STORAGE"));
	}

	/** Review and publish browser homebrew from the Campaign content picker. */
	async publishBrowserHomebrew ({select, expectStatuses, expectPreview}: {
		select: string[];
		expectStatuses: Record<string, string | RegExp>;
		expectPreview: string[];
	}): Promise<void> {
		await this.page.locator("#campaign-content-browser-load").click();
		const list = this.page.locator("#campaign-content-browser-list");
		await expect(list).toBeVisible();
		for (const [name, status] of Object.entries(expectStatuses)) {
			await expect(list.locator(`[data-brew-candidate="${name}"]`)).toContainText(status);
		}
		const publish = this.page.locator("#campaign-content-browser-publish");
		await expect(publish).toBeDisabled();
		for (const name of select) await list.locator(`[data-brew-candidate="${name}"] input[type='checkbox']`).check();
		await expect(this.page.locator("#campaign-content-browser-preview li")).toHaveText(expectPreview);
		await publish.click();
		await expect(this.page.locator("#campaign-content-browser-status"))
			.toContainText("Personal homebrew in this browser is unchanged.", {timeout: 30_000});
	}

	/**
	 * Copy a local character into a campaign from the Character Sheet and expect a content rejection that sends
	 * the player to the campaign's Campaign content panel. Follows the link and returns its panel.
	 */
	async expectLocalCharacterCopyRejectedToCampaignContent ({campaignId, name, race, expectedText}: {
		campaignId: string;
		name: string;
		race: {name: string; source: string};
		expectedText: Array<string | RegExp>;
	}): Promise<void> {
		const localId = `local-brew-${crypto.randomUUID()}`;
		await this.page.goto("/charactersheet.html?local=1");
		await waitForToolsLoaded(this.page);
		await this.page.evaluate(
			async character => (window as any).StorageUtil.pSet("charsheet-characters", [character]),
			{
				id: localId,
				name,
				abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
				classes: [{name: "Fighter", source: "PHB", level: 1}],
				race,
				hp: {current: 12, max: 12, temp: 0},
				inventory: [],
			},
		);
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?local=1&id=${encodeURIComponent(localId)}`,
			name,
		});
		await this.page.locator("#charsheet-campaign button[aria-controls='charsheet-campaign-panel']").click();
		await this.page.locator("#charsheet-campaign-panel select").selectOption(campaignId);
		allowContentPolicyCopyRejection();
		await this.page.locator("#charsheet-campaign-panel button", {hasText: "Create cloud copy"}).click();
		const rejection = this.page.locator("#charsheet-campaign [role='alert']");
		for (const text of expectedText) await expect(rejection).toContainText(text, {timeout: 30_000});
		const link = rejection.getByRole("link", {name: "Open Campaign content"});
		await expect(link).toHaveAttribute("href", `campaign.html?id=${encodeURIComponent(campaignId)}#campaign-homebrew`);
		await link.click();
		await this.page.waitForURL(url => url.pathname.endsWith("/campaign.html") && url.hash === "#campaign-homebrew", {timeout: 30_000});
		await expect(this.page.locator("#campaign-homebrew")).toHaveJSProperty("open", true, {timeout: 30_000});
		await expect(this.page.locator("#campaign-content-status")).toHaveText("", {timeout: 30_000});
	}

	async expectReadOnlyCampaignPolicySummary (campaignId: string): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("Campaign rules");
		const summary = this.page.locator("#campaign-policy-summary");
		await expect(summary).toBeVisible();
		await expect(summary).toContainText("Version 1");
		await expect(summary).toContainText("Thelemar jumping");
		await expect(summary).toContainText("Off · Advisory");
		await expect(this.page.locator("#campaign-rules-policy-manager")).toBeHidden();
		await expect(this.page.locator("#campaign-rules-form")).toBeHidden();
		await expect(summary).not.toContainText(/account|created by|note/i);
	}

	async publishCampaignRuleViaApi ({
		campaignId,
		ruleId,
		parameter,
		value,
	}: {
		campaignId: string;
		ruleId: string;
		parameter: string;
		value: boolean | string;
	}): Promise<void> {
		const managementResponse = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
		expect(managementResponse.ok()).toBe(true);
		const {management} = await managementResponse.json();
		const active = management.versions.find((version: any) => version.id === management.activeRulesVersionId);
		const policy = structuredClone(active.policy);
		policy.rules.find((rule: any) => rule.id === ruleId).parameters[parameter] = value;
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`, {
			headers: await this.getMutationHeaders(),
			data: {policy, expectedActiveRulesVersionId: active.id},
		});
		expect(response.status()).toBe(201);
	}

	async publishContentPolicyViaApi ({
		campaignId,
		sources,
		species,
		editions,
	}: {
		campaignId: string;
		sources: string[];
		species: string[];
		editions: Array<"2014" | "2024">;
	}): Promise<{rulesVersionId: string; previousRulesVersionId: string}> {
		const managementResponse = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`);
		expect(managementResponse.ok()).toBe(true);
		const {management} = await managementResponse.json();
		const active = management.versions.find((version: any) => version.id === management.activeRulesVersionId);
		expect(active).toBeTruthy();
		const policy = structuredClone(active.policy);
		policy.rules.find((rule: any) => rule.id === "content.sources.allowed").parameters.sources = sources;
		policy.rules.find((rule: any) => rule.id === "content.species.allowed").parameters.species = species;
		policy.rules.find((rule: any) => rule.id === "content.editions.allowed").parameters.editions = editions;
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy`, {
			headers: await this.getMutationHeaders(),
			data: {policy, expectedActiveRulesVersionId: active.id},
		});
		const published = await response.json();
		expect(response.status(), JSON.stringify(published)).toBe(201);
		return {rulesVersionId: published.rulesVersion.id, previousRulesVersionId: active.id};
	}

	async activateRulesPolicyVersionViaApi ({
		campaignId,
		rulesVersionId,
		expectedActiveRulesVersionId,
	}: {
		campaignId: string;
		rulesVersionId: string;
		expectedActiveRulesVersionId: string;
	}): Promise<void> {
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/rules-policy/activate`, {
			headers: await this.getMutationHeaders(),
			data: {rulesVersionId, expectedActiveRulesVersionId},
		});
		expect(response.ok(), await response.text()).toBe(true);
	}

	async expectLiveCampaignPolicySummary ({title, value}: {title: string; value: string}): Promise<void> {
		const summary = this.page.locator("#campaign-policy-summary");
		await expect(summary).toContainText(title);
		await expect(summary).toContainText(value);
	}

	async createInviteViaApi (campaignId: string, role = "player"): Promise<string> {
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/invites`, {
			headers: await this.getMutationHeaders(),
			data: {role},
		});
		expect(response.ok()).toBe(true);
		return (await response.json()).token;
	}

	async redeemInviteTokenViaApi (token: string): Promise<void> {
		const response = await this.page.request.post("/api/invites/redeem", {
			headers: await this.getMutationHeaders(),
			data: {token},
		});
		expect(response.ok()).toBe(true);
	}

	async getMembers (campaignId: string): Promise<any[]> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/members`);
		expect(response.ok()).toBe(true);
		return (await response.json()).members;
	}

	async getMemberProjectionForProtocol ({
		campaignId,
		protocolVersion,
	}: {
		campaignId: string;
		protocolVersion: "5" | "6";
	}): Promise<HubMemberProjection[]> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/members`, {
			headers: {"x-hub-protocol-version": protocolVersion},
		});
		const body = await response.text();
		expect(response.ok(), body).toBe(true);
		const projection: {members: HubMemberProjection[]} = JSON.parse(body);
		return projection.members;
	}

	async holdNextMemberProjectionResponse ({campaignId}: {campaignId: string}): Promise<DeferredMemberProjection> {
		let resolveCaptured!: (result: {status: number; body: string}) => void;
		let rejectCaptured!: (error: unknown) => void;
		let resolveCompleted!: () => void;
		let rejectCompleted!: (error: unknown) => void;
		let releaseGate!: () => void;
		let hasCaptured = false;
		const captured = new Promise<{status: number; body: string}>((resolve, reject) => {
			resolveCaptured = resolve;
			rejectCaptured = reject;
		});
		const completed = new Promise<void>((resolve, reject) => {
			resolveCompleted = resolve;
			rejectCompleted = reject;
		});
		const pReleaseGate = new Promise<void>(resolve => {
			releaseGate = resolve;
		});
		const membersPath = `**/api/campaigns/${encodeURIComponent(campaignId)}/members`;
		const handleRoute = async (route: Route): Promise<void> => {
			if (hasCaptured) {
				await route.continue();
				return;
			}
			hasCaptured = true;
			try {
				const response = await route.fetch();
				const body = await response.text();
				resolveCaptured({status: response.status(), body});
				await pReleaseGate;
				await route.fulfill({response, body});
				resolveCompleted();
			} catch (error) {
				rejectCaptured(error);
				rejectCompleted(error);
				throw error;
			}
		};
		await this.page.route(membersPath, handleRoute);
		return {
			captured,
			completed,
			release: releaseGate,
			dispose: async () => {
				releaseGate();
				await this.page.unroute(membersPath, handleRoute);
				if (hasCaptured) {
					let timeout: ReturnType<typeof setTimeout> | undefined;
					try {
						await Promise.race([
							completed,
							new Promise<void>((_resolve, reject) => {
								timeout = setTimeout(() => reject(new Error("Timed out completing the held member projection response.")), 5_000);
							}),
						]);
					} finally {
						if (timeout) clearTimeout(timeout);
					}
				}
			},
		};
	}

	async redeemInvite (inviteUrl: string, campaignName: string): Promise<void> {
		await this.page.goto(inviteUrl);
		await this.page.waitForURL(/campaign\.html\?id=/, {timeout: 30_000});
		const campaignId = new URL(this.page.url()).searchParams.get("id")!;
		await expect(this.page.locator("#campaign-content")).toBeVisible({timeout: 30_000});
		await expect(this.page.locator("#campaign-name")).toHaveText(campaignName);
		await this.waitForSelectedCampaign(campaignId);
	}

	async createCharacter ({
		campaignId,
		name,
		hpCurrent = 12,
		features = [],
		className = "Fighter",
		classSource = "PHB",
		classLevel = 1,
		spellSlots = {1: {current: 2, max: 2}},
		subclass = null,
		race = null,
		spellsKnown = [],
		rulesVersionId = null,
		inventory = null,
		rollVisibility = "all_members",
		conditions = [],
		resources = null,
	}: {
		campaignId: string;
		name: string;
		hpCurrent?: number;
		features?: Array<{name: string; source: string} & Record<string, unknown>>;
		className?: string;
		classSource?: string;
		classLevel?: number;
		spellSlots?: Record<number, {current: number; max: number}>;
		subclass?: {name: string; source: string; shortName?: string} | null;
		race?: {name: string; source: string; edition?: string} | null;
		spellsKnown?: Array<{
			id?: string;
			name: string;
			source: string;
			level: number;
			prepared?: boolean;
			sourceClass?: string;
			sourceFeature?: string;
		}>;
		rulesVersionId?: string | null;
		inventory?: Array<Record<string, unknown>> | null;
		rollVisibility?: "all_members" | "actor_and_dm";
		conditions?: Array<{name: string; source: string}>;
		resources?: Array<Record<string, unknown>> | null;
	}): Promise<any> {
		const response = await this.page.request.post("/api/characters", {
			headers: await this.getMutationHeaders(),
			data: {
				clientImportId: `e2e-${crypto.randomUUID()}`,
				campaignId,
				schemaVersion: 1,
				...(rulesVersionId ? {rulesVersionId} : {}),
				data: {
					name,
					abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
					abilityBonuses: {str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0},
					...(race ? {race} : {}),
					classes: [{name: className, source: classSource, level: classLevel, ...(subclass ? {subclass} : {})}],
					xp: 0,
					hp: {current: hpCurrent, max: 12, temp: 0},
					features,
					...(resources ? {resources} : {}),
					spellcasting: {
						ability: "wis",
						spellSlots,
						...(spellsKnown.length ? {spellsKnown, cantripsKnown: []} : {}),
					},
					conditions,
					settings: {hubRollVisibility: rollVisibility},
					inventory: inventory || [{id: "rations", item: {name: "Rations", source: "PHB"}, quantity: 5}],
					currency: {cp: 8, sp: 6, ep: 4, gp: 10, pp: 2},
				},
			},
		});
		expect(response.ok()).toBe(true);
		return (await response.json()).character;
	}

	async cloneCharacterViaApi ({characterId, campaignId}: {characterId: string; campaignId: string}): Promise<any> {
		const response = await this.page.request.post(`/api/characters/${encodeURIComponent(characterId)}/clone`, {
			headers: await this.getMutationHeaders(),
			data: {campaignId},
		});
		expect(response.ok(), await response.text()).toBe(true);
		return (await response.json()).character;
	}

	async moveCharacterViaApi ({characterId, campaignId}: {characterId: string; campaignId: string}): Promise<any> {
		const response = await this.page.request.post(`/api/characters/${encodeURIComponent(characterId)}/move`, {
			headers: await this.getMutationHeaders(),
			data: {campaignId},
		});
		expect(response.ok(), await response.text()).toBe(true);
		return (await response.json()).character;
	}

	async archiveCharacterViaApi (characterId: string): Promise<void> {
		const response = await this.page.request.delete(`/api/characters/${encodeURIComponent(characterId)}`, {
			headers: await this.getMutationHeaders(),
		});
		expect(response.ok(), await response.text()).toBe(true);
	}

	async expectDirectCharacterAdmissionRejected ({
		campaignId,
		rulesVersionId,
		name,
		source,
	}: {
		campaignId: string;
		rulesVersionId: string;
		name: string;
		source: string;
	}): Promise<void> {
		const response = await this.page.request.post("/api/characters", {
			headers: await this.getMutationHeaders(),
			data: {
				clientImportId: `e2e-denied-${crypto.randomUUID()}`,
				campaignId,
				rulesVersionId,
				schemaVersion: 1,
				data: {
					name,
					abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
					classes: [{name: "Fighter", source, level: 1}],
					hp: {current: 12, max: 12, temp: 0},
					inventory: [],
				},
			},
		});
		expect(response.status()).toBe(409);
		const body = await response.json();
		expect(body.error).toBe("CONTENT_POLICY_VIOLATION");
		expect(JSON.stringify(body)).not.toContain(name);
	}

	async createPeerEffect ({
		campaignId,
		sourceCharacterId,
		targetRef,
		amount,
	}: {
		campaignId: string;
		sourceCharacterId: string;
		targetRef: string;
		amount: number;
	}): Promise<any> {
		const commandId = crypto.randomUUID();
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/actions`, {
			headers: {...await this.getMutationHeaders(), "idempotency-key": commandId},
			data: {
				commandId,
				sourceCharacterId,
				sourceEntity: {type: "ability", uid: "steadying word|phb", version: "tst-v1"},
				effectTemplateId: "ability.steadying-word.heal",
				choice: {amount},
				targetRef,
			},
		});
		expect(response.status()).toBe(201);
		return response.json();
	}

	async submitNamedModifierAction ({
		campaignId,
		action,
		targetCharacterName,
		modifierId,
		modifier,
	}: {
		campaignId: string;
		action: "add" | "update" | "remove";
		targetCharacterName: string;
		modifierId?: string;
		modifier?: Partial<{
			name: string;
			type: string;
			value: number;
			note: string;
			conditional: string;
			duration: string;
			enabled: boolean;
			advantage: boolean;
			disadvantage: boolean;
			perLevel: boolean;
			proficiencyBonus: boolean;
			halfProficiency: boolean;
		}>;
	}): Promise<any> {
		await this.prepareNamedModifierAction({campaignId, action, targetCharacterName, modifierId, modifier});
		return this.submitPreparedNamedModifierAction({campaignId, action});
	}

	async prepareNamedModifierAction ({
		campaignId,
		action,
		targetCharacterName,
		modifierId,
		modifier,
	}: {
		campaignId: string;
		action: "add" | "update" | "remove";
		targetCharacterName: string;
		modifierId?: string;
		modifier?: Partial<{
			name: string;
			type: string;
			value: number;
			note: string;
			conditional: string;
			duration: string;
			enabled: boolean;
			advantage: boolean;
			disadvantage: boolean;
			perLevel: boolean;
			proficiencyBonus: boolean;
			halfProficiency: boolean;
		}>;
	}): Promise<void> {
		const actionType = `named_modifier_${action}`;
		await this.gotoCampaign(campaignId);
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates connected");
		const workbench = this.page.locator("#campaign-workbench");
		if (!await workbench.evaluate(element => (element as HTMLDetailsElement).open)) {
			await workbench.locator(":scope > summary").click();
		}

		const typeSelect = this.page.locator("#campaign-action-type");
		const actionOption = typeSelect.locator(`option[value="${actionType}"]`);
		await expect(actionOption).not.toHaveAttribute("hidden");
		await expect(actionOption).toBeEnabled();
		await typeSelect.selectOption(actionType);
		await this.page.locator("#campaign-action-target").selectOption({label: targetCharacterName});

		if (action === "update" || action === "remove") {
			if (!modifierId) throw new Error("A modifier ID is required for update and remove actions.");
			const modifierTarget = this.page.locator("#campaign-action-modifier-target");
			await expect(modifierTarget.locator(`option[value="${modifierId}"]`)).toHaveCount(1);
			await modifierTarget.selectOption(modifierId);
		}

		if (action !== "remove") {
			const textFields = [
				["name", "#campaign-action-modifier-name"],
				["type", "#campaign-action-modifier-type"],
				["value", "#campaign-action-modifier-value"],
				["note", "#campaign-action-modifier-note"],
				["conditional", "#campaign-action-modifier-conditional"],
				["duration", "#campaign-action-modifier-duration"],
			] as const;
			for (const [field, selector] of textFields) {
				const value = modifier?.[field];
				if (value !== undefined) await this.page.locator(selector).fill(`${value}`);
			}
			const checkboxes = [
				["enabled", "#campaign-action-modifier-enabled"],
				["advantage", "#campaign-action-modifier-advantage"],
				["disadvantage", "#campaign-action-modifier-disadvantage"],
				["perLevel", "#campaign-action-modifier-per-level"],
				["proficiencyBonus", "#campaign-action-modifier-proficiency"],
				["halfProficiency", "#campaign-action-modifier-half-proficiency"],
			] as const;
			for (const [field, selector] of checkboxes) {
				const value = modifier?.[field];
				if (value === undefined) continue;
				const checkbox = this.page.locator(selector);
				if (value) await checkbox.check();
				else await checkbox.uncheck();
			}
		}
	}

	async submitPreparedNamedModifierAction ({
		campaignId,
		action,
	}: {
		campaignId: string;
		action: "add" | "update" | "remove";
	}): Promise<any> {
		const responsePromise = this.page.waitForResponse(response =>
			response.request().method() === "POST"
			&& new URL(response.url()).pathname === `/api/campaigns/${encodeURIComponent(campaignId)}/actions`,
		);
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		const response = await responsePromise;
		const responseText = await response.text();
		expect(response.ok(), `Named modifier ${action} failed with HTTP ${response.status()}: ${responseText}`).toBe(true);
		const result = JSON.parse(responseText);
		const statusMessage = result?.operation?.changed === false
			? "Effect recorded; the character was already in that state."
			: ({
				add: "Effect applied.",
				update: "Custom modifier updated.",
				remove: "Custom modifier removed.",
			}[action]);
		await expect(this.page.locator("#campaign-action-form-status")).toHaveText(statusMessage);
		return result;
	}

	private async prepareCampaignAction ({
		campaignId,
		actionType,
		targetCharacterName,
	}: {
		campaignId: string;
		actionType: string;
		targetCharacterName: string;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates connected");
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: targetCharacterName});
		const typeSelect = this.page.locator("#campaign-action-type");
		const actionOption = typeSelect.locator(`option[value="${actionType}"]`);
		await expect(actionOption).not.toHaveAttribute("hidden");
		await expect(actionOption).toBeEnabled();
		await typeSelect.selectOption(actionType);
		// Re-select after the type change so the target-dependent options (active effect groups) refresh for it.
		await this.page.locator("#campaign-action-target").selectOption({label: targetCharacterName});
	}

	private async submitPreparedCampaignAction ({
		campaignId,
		label,
		statusMessage,
		unchangedStatusMessage = "Effect recorded; the character was already in that state.",
	}: {
		campaignId: string;
		label: string;
		statusMessage: string;
		unchangedStatusMessage?: string;
	}): Promise<any> {
		const responsePromise = this.page.waitForResponse(response =>
			response.request().method() === "POST"
			&& new URL(response.url()).pathname === `/api/campaigns/${encodeURIComponent(campaignId)}/actions`,
		);
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		const response = await responsePromise;
		const responseText = await response.text();
		expect(response.ok(), `${label} failed with HTTP ${response.status()}: ${responseText}`).toBe(true);
		const result = JSON.parse(responseText);
		await expect(this.page.locator("#campaign-action-form-status")).toHaveText(
			result?.operation?.changed === false
				? unchangedStatusMessage
				: statusMessage,
		);
		return result;
	}

	/** Apply or remove a curated effect group (ADR 0023) through the DM workbench; `groupKey` is the server key. */
	async submitEffectGroupAction ({
		campaignId,
		action,
		targetCharacterName,
		groupKey,
		castLevel,
	}: {
		campaignId: string;
		action: "apply" | "remove";
		targetCharacterName: string;
		groupKey: string;
		castLevel?: number;
	}): Promise<any> {
		await this.prepareCampaignAction({campaignId, actionType: `effect_group_${action}`, targetCharacterName});
		const groupSelect = this.page.locator("#campaign-action-effect-group");
		await expect(groupSelect.locator(`option[value="${groupKey}"]`)).toHaveCount(1, {timeout: 30_000});
		await groupSelect.selectOption(groupKey);
		const castLevelSelect = this.page.locator("#campaign-action-effect-group-cast-level");
		if (castLevel != null) {
			await expect(castLevelSelect).toBeEnabled();
			await castLevelSelect.selectOption(`${castLevel}`);
		} else {
			await expect(castLevelSelect).toBeDisabled();
		}
		return this.submitPreparedCampaignAction({
			campaignId,
			label: `Effect group ${action}`,
			statusMessage: action === "apply" ? "Effect applied." : "Curated effect removed.",
		});
	}

	async grantTemporaryHitPoints ({
		campaignId,
		targetCharacterName,
		amount,
	}: {
		campaignId: string;
		targetCharacterName: string;
		amount: number;
	}): Promise<any> {
		await this.prepareCampaignAction({campaignId, actionType: "hp_temp_grant", targetCharacterName});
		await this.page.locator("#campaign-action-value").fill(`${amount}`);
		return this.submitPreparedCampaignAction({
			campaignId,
			label: "Temporary hit point grant",
			statusMessage: "Temporary hit points granted.",
		});
	}

	/**
	 * Submit one ADR 0023 counter-pack operation from the DM workbench. The counter options stay hidden until
	 * `/api/meta` advertises `character.dm_typed_actions.v1`; only the fields relevant to `actionType` are filled.
	 */
	async submitDmCounterAction ({
		campaignId,
		targetCharacterName,
		actionType,
		statusMessage,
		amount,
		inspiration,
		exhaustionDelta,
		resourceBinding,
		hitDie,
		deathSaves,
	}: {
		campaignId: string;
		targetCharacterName: string;
		actionType: string;
		statusMessage: string;
		amount?: number;
		inspiration?: boolean;
		exhaustionDelta?: number;
		resourceBinding?: string;
		hitDie?: "d6" | "d8" | "d10" | "d12";
		deathSaves?: {successes: number; failures: number};
	}): Promise<any> {
		await this.prepareCampaignAction({campaignId, actionType, targetCharacterName});
		await expect(this.page.locator("#campaign-action-counter-fields")).toBeVisible();
		if (amount != null) await this.page.locator("#campaign-action-value").fill(`${amount}`);
		if (inspiration != null) await this.page.locator("#campaign-action-inspiration").selectOption(`${inspiration}`);
		if (exhaustionDelta != null) await this.page.locator("#campaign-action-exhaustion-delta").fill(`${exhaustionDelta}`);
		if (resourceBinding != null) await this.page.locator("#campaign-action-resource-binding").selectOption(resourceBinding);
		if (hitDie != null) await this.page.locator("#campaign-action-hit-die").selectOption(hitDie);
		if (deathSaves) {
			await this.page.locator("#campaign-action-death-save-successes").fill(`${deathSaves.successes}`);
			await this.page.locator("#campaign-action-death-save-failures").fill(`${deathSaves.failures}`);
		}
		return this.submitPreparedCampaignAction({
			campaignId,
			label: `DM counter ${actionType}`,
			statusMessage,
			unchangedStatusMessage: "No change: the character was already at that value.",
		});
	}

	async deferNextCharacterPatchResponse (characterId: string): Promise<void> {
		if (this._deferredCharacterPatchResponse) throw new Error("A character PATCH response is already deferred.");
		const matcher = (url: URL) => url.pathname === `/api/characters/${encodeURIComponent(characterId)}`;
		let release!: () => void;
		const releaseGate = new Promise<void>(resolve => release = resolve);
		let markCompleted!: () => void;
		const completed = new Promise<void>(resolve => markCompleted = resolve);
		let started = false;
		let committed = false;
		let responseOk = false;
		let intercepted = false;
		const handler = async (route: Route): Promise<void> => {
			if (route.request().method() !== "PATCH" || intercepted) return route.continue();
			intercepted = true;
			started = true;
			try {
				const response = await route.fetch();
				committed = true;
				responseOk = response.ok();
				await releaseGate;
				await route.fulfill({response});
			} finally {
				markCompleted();
			}
		};
		const deferred = {
			matcher,
			handler,
			release,
			completed,
			get started () { return started; },
			get committed () { return committed; },
			get responseOk () { return responseOk; },
		};
		this._deferredCharacterPatchResponse = deferred;
		await this.page.route(matcher, deferred.handler);
	}

	async waitForDeferredCharacterPatchCommit (): Promise<void> {
		const deferred = this._deferredCharacterPatchResponse;
		if (!deferred) throw new Error("No character PATCH response is deferred.");
		await expect.poll(() => deferred.committed, {timeout: 30_000}).toBe(true);
		expect(deferred.responseOk, "The held owner PATCH must have committed successfully.").toBe(true);
	}

	async releaseDeferredCharacterPatchResponse (): Promise<void> {
		const deferred = this._deferredCharacterPatchResponse;
		if (!deferred) throw new Error("No character PATCH response is deferred.");
		deferred.release();
		if (deferred.started) await deferred.completed;
		await this.page.unroute(deferred.matcher, deferred.handler);
		this._deferredCharacterPatchResponse = null;
	}

	async copyLocalCharacterFromSheet ({campaignId, name}: {campaignId: string; name: string}): Promise<any> {
		const localId = `local-${crypto.randomUUID()}`;
		const localCharacter = {
			id: localId,
			name,
			abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
			classes: [{name: "Fighter", source: "PHB", level: 1}],
			xp: 0,
			hp: {current: 12, max: 12, temp: 0},
			spellcasting: {spellSlots: {1: {current: 2, max: 2}}},
			conditions: [],
			inventory: [{id: "rations", item: {name: "Rations", source: "PHB"}, quantity: 5}],
			currency: {cp: 8, sp: 6, ep: 4, gp: 10, pp: 2},
		};
		await this.page.goto("/charactersheet.html");
		await waitForToolsLoaded(this.page);
		await this.page.evaluate(
			async character => (window as any).StorageUtil.pSet("charsheet-characters", [character]),
			localCharacter,
		);
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?id=${encodeURIComponent(localId)}`,
			name,
		});
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-title")).toHaveText("Local character");
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-detail")).toContainText("original stays local");
		const toggle = this.page.locator("#charsheet-campaign button[aria-controls='charsheet-campaign-panel']");
		await expect(toggle).toHaveText("Add to campaign");
		await toggle.click();
		await expect(this.page.locator("#charsheet-campaign-panel")).toContainText("Your local original stays on this device");
		await expect(this.page.locator("#charsheet-campaign-panel select")).toBeFocused();
		await expect(toggle).toHaveText("Close");
		await toggle.click();
		await expect(this.page.locator("#charsheet-campaign-panel")).toBeHidden();
		await expect(toggle).toHaveText("Add to campaign");
		await expect(toggle).toBeFocused();
		await toggle.click();
		await this.page.locator("#charsheet-campaign-panel select").selectOption(campaignId);
		// The cloud copy opens on a fresh sheet document whose init reads /api/session; hold that read until
		// the next step navigates away so the navigation, not the server, ends it (see the helper).
		const sheetSessionHold = await this._holdSheetSessionReadUntilNextNavigation();
		await this.page.locator("#charsheet-campaign-panel button", {hasText: "Create cloud copy"}).click();
		await this.page.waitForURL(url => url.searchParams.get("hubCampaign") === campaignId, {timeout: 30_000});
		const characterId = new URL(this.page.url()).searchParams.get("id");
		expect(characterId).toBeTruthy();
		const character = await this.getCharacter(characterId!);
		expect(character.clientImportId).toBe(localId);
		expect(character.data.name).toBe(name);
		expect(character.data.hp).toEqual(expect.objectContaining({current: 12, max: 12, temp: 0}));
		expect(character.data.currency).toEqual(expect.objectContaining({gp: 10}));
		expect(character.data.inventory).toEqual(expect.arrayContaining([
			expect.objectContaining({id: "rations", quantity: 5}),
		]));
		const localCharacters = await this.page.evaluate(
			async () => (window as any).StorageUtil.pGet("charsheet-characters"),
		);
		expect(localCharacters).toContainEqual(expect.objectContaining({id: localId, name}));
		await sheetSessionHold.waitUntilHeld();
		return character;
	}

	/**
	 * Hold the cloud-copy sheet document's `/api/session` read across the test's next navigation, so that
	 * navigation cancels the sheet's own in-flight init request even on a fast runner. The sheet must treat
	 * that as teardown, not log "Failed to initialize character sheet" (the strict console gate rejects it).
	 * The document's first read (the shared site context, which the load handler awaits) is let through so
	 * the hold lands on the sheet init's own repository session read — the request cancelled in the drill.
	 * The hold is released — and the route removed — when the main frame commits a document other than the
	 * held sheet, or after a bounded fallback so a run that never navigates away cannot deadlock.
	 */
	private async _holdSheetSessionReadUntilNextNavigation (): Promise<{waitUntilHeld: () => Promise<void>}> {
		const routePattern = "**/api/session";
		const isCloudCopySheet = (url: string) => {
			try {
				const parsed = new URL(url);
				return parsed.pathname.endsWith("/charactersheet.html") && parsed.searchParams.has("hubCampaign");
			} catch {
				return false;
			}
		};
		let isReleased = false;
		let passedSheetReads = 0;
		let releaseGate = () => {};
		const gate = new Promise<void>(resolve => { releaseGate = resolve; });
		const holdSignal = createHoldSignal("The cloud-copy sheet's /api/session hold", 15_000);
		let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
		const onRoute = async (route: Route) => {
			const request = route.request();
			let frameUrl = "";
			try {
				frameUrl = request.frame().url();
			} catch {
				// Worker requests have no frame; they are never held.
			}
			if (!isReleased && request.resourceType() === "fetch" && isCloudCopySheet(frameUrl)) {
				// The first read is the shared site context's, which the sheet's load handler awaits before it
				// starts its own init; holding it would stall the sheet before init. Hold the sheet's own reads.
				if (passedSheetReads++ >= 1) {
					holdSignal.markHeld();
					await gate;
				}
			}
			// The navigation normally cancelled the held request already; that is the expected outcome.
			await route.continue().catch(() => {});
		};
		const release = () => {
			if (isReleased) return;
			isReleased = true;
			clearTimeout(fallbackTimer);
			this.page.off("framenavigated", onFrameNavigated);
			releaseGate();
			void this.page.unroute(routePattern, onRoute).catch(() => {});
		};
		const onFrameNavigated = (frame: ReturnType<Page["mainFrame"]>) => {
			if (frame === this.page.mainFrame() && !isCloudCopySheet(frame.url())) release();
		};
		await this.page.route(routePattern, onRoute);
		this.page.on("framenavigated", onFrameNavigated);
		fallbackTimer = setTimeout(release, 120_000);
		// Bounded and loud: a sheet that never issues the held read fails the step rather than skipping the race.
		return {waitUntilHeld: holdSignal.pWaitUntilHeld};
	}

	async expectLocalCharacterCopyRejectedByContentPolicy ({
		campaignId,
		name,
		source,
	}: {
		campaignId: string;
		name: string;
		source: string;
	}): Promise<void> {
		const localId = `local-denied-${crypto.randomUUID()}`;
		const localCharacter = {
			id: localId,
			name,
			abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
			classes: [{name: "Fighter", source, level: 1}],
			hp: {current: 12, max: 12, temp: 0},
			inventory: [],
		};
		await this.page.goto("/charactersheet.html?local=1");
		await waitForToolsLoaded(this.page);
		await this.page.evaluate(
			async character => (window as any).StorageUtil.pSet("charsheet-characters", [character]),
			localCharacter,
		);
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?local=1&id=${encodeURIComponent(localId)}`,
			name,
		});
		const toggle = this.page.locator("#charsheet-campaign button[aria-controls='charsheet-campaign-panel']");
		await expect(toggle).toHaveText("Add to campaign");
		await toggle.click();
		await this.page.locator("#charsheet-campaign-panel select").selectOption(campaignId);
		allowContentPolicyCopyRejection();
		await this.page.locator("#charsheet-campaign-panel button", {hasText: "Create cloud copy"}).click();
		const rejection = this.page.locator("#charsheet-campaign [role='alert']");
		await expect(rejection).toContainText("The campaign can't accept some of this character's content");
		await expect(rejection).toContainText(`class Fighter (${source})`);
		expect(new URL(this.page.url()).searchParams.get("id")).toBe(localId);
		expect(new URL(this.page.url()).searchParams.get("local")).toBe("1");
		const localCharacters = await this.page.evaluate(
			async () => (window as any).StorageUtil.pGet("charsheet-characters"),
		);
		expect(localCharacters).toContainEqual(expect.objectContaining({id: localId, name}));
	}

	async openBringExistingCharacter (): Promise<void> {
		const disclosure = this.page.locator("#campaign-bring-existing");
		await expect(disclosure).toBeVisible({timeout: 15_000});
		if (!await disclosure.evaluate(element => (element as HTMLDetailsElement).open)) {
			await disclosure.locator(":scope > summary").click();
		}
		await expect(disclosure).toHaveJSProperty("open", true);
	}

	async openLocalCharacterCopyPicker (): Promise<void> {
		await this.openBringExistingCharacter();
		await this.page.locator("#campaign-upload-local").click();
		await expect(this.page.locator("#campaign-upload-local-select")).toBeFocused();
	}

	/**
	 * "Create character in this campaign": the builder opens under campaign authority, finishes a minimal
	 * campaign-allowed build, and lands on the cloud campaign character. Returns its id.
	 */
	async createCharacterInCampaign ({campaignId, name, campaignName, deniedRace}: {
		campaignId: string;
		name: string;
		campaignName: string;
		deniedRace?: string;
	}): Promise<string> {
		await this.gotoCampaign(campaignId);
		const create = this.page.locator("#campaign-create-character");
		await expect(create).toBeVisible();
		await expect(create).toHaveText("Create character in this campaign");
		// Nothing, not even the page's blank placeholder, may reach the campaign before the builder finishes.
		let isCreatePosted = false;
		this.page.on("request", request => {
			if (request.method() === "POST" && new URL(request.url()).pathname === "/api/characters") isCreatePosted = true;
		});
		await create.click();
		await this.page.waitForURL(/charactersheet\.html\?hubCampaign=/, {timeout: 30_000});
		await waitForToolsLoaded(this.page);
		const builder = new BuilderWizardPage(this.page);
		await expect(builder.wizardContainer).toBeVisible({timeout: 30_000});
		await expect(this.page.locator("#charsheet-builder-campaign-notice")).toContainText("You're creating this character in the campaign");
		await expect(this.page.locator("#charsheet-builder-campaign-notice")).toContainText("not synced");
		expect(new URL(this.page.url()).searchParams.has("hubAction")).toBe(false);
		expect(await this.page.evaluate(() => (window as any).charSheet.isCampaignCreateBuildPending())).toBe(true);

		await builder.completeNameStep(name);
		const raceNames = this.page.locator("#builder-race-list .charsheet__builder-list-item-name");
		await expect(raceNames.filter({hasText: /^Human\b/}).first()).toBeVisible({timeout: 30_000});
		if (deniedRace) await expect(raceNames.filter({hasText: new RegExp(`^${deniedRace}\\b`)})).toHaveCount(0);
		const expectStep = (step: number) => expect.poll(() => builder.getCurrentStep(), {timeout: 10_000}).toBe(step);
		await builder.selectRaceExact("Human", "PHB'14");
		if (await builder.hasSubraceSelection()) {
			const subrace = builder.subraceSelect.locator("option:not([value=''])").first();
			await builder.subraceSelect.selectOption({value: (await subrace.getAttribute("value"))!});
		}
		await builder.selectAllRacialChoices();
		await builder.clickNext();
		await expectStep(2);
		await builder.selectBackgroundExact("Soldier", "PHB'14");
		await builder.selectFirstAvailableFeatureOptions(10);
		await builder.clickNext();
		await expectStep(3);
		await builder.selectClassExact("Fighter", "PHB'14");
		await builder.selectFirstAvailableSkills(2);
		await builder.selectFirstAvailableOptionalFeatures(1);
		await builder.selectFirstAvailableFeatureOptions(10);
		await builder.clickNext();
		await expectStep(4);
		await builder.assignStandardArrayDefaults();
		await builder.clickNext();
		await expectStep(5);
		await builder.selectEquipmentOption("gold");
		await builder.clickNext();
		await expectStep(6);
		await builder.autoFillStartingSpells();
		await builder.clickNext();
		await builder.acceptSkipSpellsDialog();
		await expectStep(7);
		// Nothing reaches the campaign until the build finishes.
		expect(isCreatePosted).toBe(false);

		const createResponse = this.page.waitForResponse(response =>
			response.request().method() === "POST" && new URL(response.url()).pathname === "/api/characters",
		{timeout: 60_000});
		await builder.fillDetails({name});
		await builder.finishWizard();
		const created = await (await createResponse).json();
		const characterId = created.character?.id ?? created.id;
		expect(characterId).toBeTruthy();
		await expect.poll(() => new URL(this.page.url()).searchParams.get("id"), {timeout: 30_000}).toBe(characterId);
		expect(new URL(this.page.url()).searchParams.get("hubCampaign")).toBe(campaignId);
		await expect(this.page.locator(".charsheet__campaign-authority--local")).toHaveCount(0);
		// The connection panel must settle on the campaign, not stay on the opening "Checking…" load.
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-title")).toHaveText(campaignName, {timeout: 30_000});
		await expect(this.page.locator(".toast").filter({hasText: `Backup of ${name} (${campaignName})`}).first())
			.toBeVisible({timeout: 15_000});
		return characterId;
	}

	async expectCampaignCharacterListed ({campaignId, name}: {campaignId: string; name: string}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await expect(this.page.locator("#campaign-character-list")).toContainText(name, {timeout: 30_000});
	}

	/** The one-time local backup the campaign create left in this browser, as the local sheet stores it. */
	async getCampaignCreateLocalBackups (campaignId: string): Promise<any[]> {
		const characters = await this.page.evaluate(async () => (window as any).StorageUtil.pGet("charsheet-characters"));
		return (characters || []).filter((character: any) => character?.localBackup?.campaignId === campaignId);
	}

	/** Pre-flight blocks an incompatible "Add cloud copy" before any POST, naming the content the server would reject. */
	async expectLocalCharacterCopyPreflightBlocked ({campaignId, localCharacterName, expectedText}: {
		campaignId: string;
		localCharacterName: string;
		expectedText: Array<string | RegExp>;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		let isCreatePosted = false;
		const onRequest = (request: any) => {
			if (request.method() === "POST" && new URL(request.url()).pathname === "/api/characters") isCreatePosted = true;
		};
		this.page.on("request", onRequest);
		try {
			await this.openLocalCharacterCopyPicker();
			await this.page.locator("#campaign-upload-local-select").selectOption({label: localCharacterName});
			await this.page.locator("#campaign-upload-local-confirm").click();
			const status = this.page.locator("#campaign-upload-local-status");
			for (const text of expectedText) await expect(status).toContainText(text);
			await expect(status).toContainText("The local original is unchanged.");
			expect(isCreatePosted).toBe(false);
		} finally {
			this.page.off("request", onRequest);
		}
	}

	async seedLocalCharacterForCampaignImport ({
		name,
		classSource = "PHB",
		race = {name: "Human (Base)", source: "PHB", edition: "classic"},
	}: {
		name: string;
		classSource?: string;
		race?: {name: string; source: string; edition?: string};
	}): Promise<string> {
		const localId = `local-context-${crypto.randomUUID()}`;
		await this.page.goto("/charactersheet.html?local=1");
		await waitForToolsLoaded(this.page);
		await this.page.evaluate(
			async character => {
				const storage = (window as any).StorageUtil;
				await storage.pSet("charsheet-characters", [...(await storage.pGet("charsheet-characters") || []), character]);
			},
			{
				id: localId,
				name,
				abilities: {str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10},
				classes: [{name: "Fighter", source: classSource, level: 1}],
				race,
				hp: {current: 12, max: 12, temp: 0},
				inventory: [],
			},
		);
		return localId;
	}

	async expectCurrentRulesVersionUsedForImportAndAward ({
		campaignId,
		rulesVersionId,
		localCharacterName,
	}: {
		campaignId: string;
		rulesVersionId: string;
		localCharacterName: string;
	}): Promise<void> {
		await expect(this.page.locator("#campaign-policy-summary-status")).toContainText("Version 2", {timeout: 30_000});

		const createRequest = this.page.waitForRequest(request =>
			request.method() === "POST"
			&& new URL(request.url()).pathname === "/api/characters",
		);
		await this.openLocalCharacterCopyPicker();
		await this.page.locator("#campaign-upload-local-select").selectOption({label: localCharacterName});
		await this.page.locator("#campaign-upload-local-confirm").click();
		expect((await createRequest).postDataJSON()).toEqual(expect.objectContaining({rulesVersionId}));
		await expect(this.page.locator("#campaign-upload-local-status")).toContainText(`${localCharacterName} was added as a cloud copy`);

		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-item-source-catalog").click();
		await expect(this.page.locator("#campaign-item-source-catalog")).toHaveAttribute("aria-selected", "true");
		await this.page.locator("#campaign-item-search").fill("Dagger");
		const itemResults = this.page.locator("#campaign-item-results");
		const daggerOption = itemResults.locator("option").filter({hasText: /^Dagger — PHB · catalog$/});
		await expect(daggerOption).toHaveCount(1);
		await itemResults.selectOption(await daggerOption.getAttribute("value") || "");
		await this.page.locator("#campaign-item-use-selection").click();
		await expect(this.page.locator("#campaign-item-selection-summary")).toContainText("Dagger · PHB");
		await this.selectItemAwardTargets([localCharacterName]);
		await this.page.locator("#campaign-item-quantity").fill("1");
		await expect(this.page.locator("#campaign-item-form button[type='submit']")).toBeEnabled();
		const awardRequest = this.page.waitForRequest(request =>
			request.method() === "POST"
			&& new URL(request.url()).pathname === `/api/campaigns/${campaignId}/item-awards`,
		);
		await this.submitProjectionFormWhenReady("campaign-item-form");
		expect((await awardRequest).postDataJSON()).toEqual(expect.objectContaining({rulesVersionId}));
		await expect(this.page.locator("#campaign-item-form-status")).toContainText("1 × Dagger awarded");
	}

	async expectDetachedCharacterInHub ({characterId, name}: {characterId: string; name: string}): Promise<void> {
		await this.gotoHub();
		const section = this.page.locator("#hub-detached-characters");
		await expect(section).toBeVisible();
		const row = section.locator(".hub-data-row", {hasText: name});
		await expect(row).toContainText("Stored online · choose a campaign");
		await expect(row).toHaveAttribute("href", `charactersheet.html?id=${characterId}&hubCharacter=1`);
	}

	async attachDetachedCharacterFromSheet ({characterId, campaignId, name}: {characterId: string; campaignId: string; name: string}): Promise<void> {
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?id=${encodeURIComponent(characterId)}&hubCharacter=1`,
			name,
		});
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-title")).toHaveText("Cloud character");
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-detail")).toContainText("not attached to a campaign");
		await this.page.locator("#charsheet-campaign button", {hasText: "Add to campaign"}).click();
		await expect(this.page.locator("#charsheet-campaign-panel")).toContainText("No local or cloud copy will be deleted");
		await this.page.locator("#charsheet-campaign-panel select").selectOption(campaignId);
		await this.page.locator("#charsheet-campaign-panel button", {hasText: "Add character"}).click();
		await this.page.waitForURL(url =>
			url.searchParams.get("id") === characterId
			&& url.searchParams.get("hubCampaign") === campaignId,
		{timeout: 30_000});
	}

	async cloneCharacterFromSheet ({
		characterId,
		sourceCampaignId,
		targetCampaignId,
		name,
	}: {
		characterId: string;
		sourceCampaignId: string;
		targetCampaignId: string;
		name: string;
	}): Promise<any> {
		await this.openCharacterSheet({campaignId: sourceCampaignId, characterId, name});
		await this.page.locator("#charsheet-campaign button", {hasText: "Campaign options"}).click();
		const panel = this.page.locator("#charsheet-campaign-panel");
		await expect(panel).toContainText("A separate character will be created");
		await panel.locator("select").selectOption(targetCampaignId);
		await expect(panel.locator("button", {hasText: "Create cloud copy"})).toBeVisible();
		await panel.locator("button", {hasText: "Create cloud copy"}).click();
		await this.page.waitForURL(url =>
			url.searchParams.get("hubCampaign") === targetCampaignId
			&& url.searchParams.get("id") !== characterId,
		{timeout: 30_000});
		const cloneId = new URL(this.page.url()).searchParams.get("id");
		expect(cloneId).toBeTruthy();
		return this.getCharacter(cloneId!);
	}

	async prepareCharacterMove ({
		characterId,
		sourceCampaignId,
		targetCampaignId,
		name,
	}: {
		characterId: string;
		sourceCampaignId: string;
		targetCampaignId: string;
		name: string;
	}): Promise<void> {
		await this.openCharacterSheet({campaignId: sourceCampaignId, characterId, name});
		await this.page.locator("#charsheet-campaign button", {hasText: "Campaign options"}).click();
		const panel = this.page.locator("#charsheet-campaign-panel");
		await panel.locator("select").selectOption(targetCampaignId);
		await panel.locator("button", {hasText: "Review move instead"}).click();
		await expect(panel).toContainText("Move compatibility");
		await expect(panel).toContainText("Campaign rules match.");
		await expect(panel).toContainText("Campaign homebrew matches.");
		await expect(panel).toContainText("Pending incoming actions are cancelled");
		await expect(panel.locator("button", {hasText: "Move character"})).toBeDisabled();
	}

	async attemptPreparedCharacterMoveExpectingLeaseRefusal (): Promise<void> {
		allowHubConsoleErrors(hubResourceFailure({
			status: 409,
			url: /\/api\/characters\/[^/?#]+\/move$/,
			reason: "Another device holds the lease on purpose, so the BFF refuses the move with 409 CHARACTER_LEASE_CONFLICT.",
		}));
		const panel = this.page.locator("#charsheet-campaign-panel");
		await panel.getByLabel("I understand that this moves the character instead of creating a copy.").check();
		await panel.locator("button", {hasText: "Move character"}).click();
		await expect(this.page.locator("#charsheet-campaign .charsheet__campaign-feedback--error"))
			.toContainText("Another device is editing this character");
		await expect(panel).toContainText("Move compatibility");
	}

	async completePreparedCharacterMove ({
		characterId,
		targetCampaignId,
	}: {
		characterId: string;
		targetCampaignId: string;
	}): Promise<{idempotencyKey: string; rulesVersionId: string | null}> {
		const panel = this.page.locator("#charsheet-campaign-panel");
		await panel.getByLabel("I understand that this moves the character instead of creating a copy.").check();
		const responsePromise = this.page.waitForResponse(response =>
			response.request().method() === "POST"
			&& new URL(response.url()).pathname === `/api/characters/${characterId}/move`
			&& response.status() === 200,
		);
		await panel.locator("button", {hasText: "Move character"}).click();
		const moveResponse = await responsePromise;
		const idempotencyKey = moveResponse.request().headers()["idempotency-key"];
		const requestData = moveResponse.request().postDataJSON() as {campaignId?: string; rulesVersionId?: string | null};
		expect(idempotencyKey).toBeTruthy();
		expect(requestData.campaignId).toBe(targetCampaignId);
		await this.page.waitForURL(url =>
			url.searchParams.get("id") === characterId
			&& url.searchParams.get("hubCampaign") === targetCampaignId,
		{timeout: 30_000});
		await expect.poll(
			() => this.page.evaluate(() => {
				const charSheet = (window as any).charSheet;
				return !!charSheet && !charSheet._characterRepository?.hasPendingWrites?.();
			}),
			{timeout: 30_000},
		).toBe(true);
		return {idempotencyKey, rulesVersionId: requestData.rulesVersionId ?? null};
	}

	async acquireCharacterLease (characterId: string): Promise<void> {
		const response = await this.page.request.post(`/api/characters/${encodeURIComponent(characterId)}/lease`, {
			headers: await this.getMutationHeaders(),
			data: {takeover: false},
		});
		expect(response.ok()).toBe(true);
		const {lease} = await response.json();
		this._characterLeases.set(characterId, lease);
	}

	async releaseCharacterLease (characterId: string): Promise<void> {
		let lease = this._characterLeases.get(characterId) || await this.page.evaluate(id => {
			const charSheet = (window as any).charSheet;
			return charSheet?._characterRepository?._leases?.get(id) || null;
		}, characterId);
		if (!lease) {
			await this.acquireCharacterLease(characterId);
			lease = this._characterLeases.get(characterId);
		}
		expect(lease).toBeTruthy();
		const response = await this.page.request.post(`/api/characters/${encodeURIComponent(characterId)}/lease/release`, {
			headers: await this.getLeaseReleaseHeaders(),
			data: {leaseEpoch: lease.epoch, expiresAt: lease.expiresAt},
		});
		const responseBody = await response.text();
		expect(
			response.ok(),
			`Lease release failed with HTTP ${response.status()}: ${responseBody}`,
		).toBe(true);
		expect(JSON.parse(responseBody).released).toEqual(expect.any(Boolean));
		this._characterLeases.delete(characterId);
	}

	async replayCharacterMove ({
		characterId,
		campaignId,
		idempotencyKey,
		rulesVersionId,
	}: {
		characterId: string;
		campaignId: string;
		idempotencyKey: string;
		rulesVersionId: string | null;
	}): Promise<any> {
		const headers = await this.getMutationHeaders();
		headers["idempotency-key"] = idempotencyKey;
		const response = await this.page.request.post(`/api/characters/${encodeURIComponent(characterId)}/move`, {
			headers,
			data: {campaignId, rulesVersionId},
		});
		expect(response.ok()).toBe(true);
		return response.json();
	}

	async createNearLimitCharacter ({campaignId, name}: {campaignId: string; name: string}): Promise<any> {
		const response = await this.page.request.post("/api/characters", {
			headers: await this.getMutationHeaders(),
			data: {
				clientImportId: `e2e-large-${crypto.randomUUID()}`,
				campaignId,
				schemaVersion: 1,
				data: {name, notes: "x".repeat(1_400_000), inventory: [], currency: {}},
			},
		});
		expect(response.ok()).toBe(true);
		return (await response.json()).character;
	}

	async logRolls ({campaignId, characterId, count, visibility = "all_members"}: {campaignId: string; characterId: string; count: number; visibility?: "all_members" | "actor_and_dm" | "dm_only"}): Promise<void> {
		const chunks = Array.from({length: Math.ceil(count / 20)}, (_, chunkIndex) =>
			Array.from({length: Math.min(20, count - chunkIndex * 20)}, (_, offset) => chunkIndex * 20 + offset),
		);
		for (const chunk of chunks) {
			const headers = await Promise.all(chunk.map(() => this.getMutationHeaders()));
			const responses = await Promise.all(chunk.map((index, offset) => this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/rolls`, {
				headers: headers[offset],
				data: {
					characterId,
					formula: "1d20+5",
					total: 6 + (index % 20),
					context: `Load roll ${index}`,
					visibility,
					detail: {},
				},
			})));
			const failures = await Promise.all(responses.map(async (response, offset) => response.ok()
				? null
				: {
					index: chunk[offset],
					status: response.status(),
					body: await response.text(),
				}));
			expect(failures.filter(Boolean), "Every load-test roll request must commit successfully.").toEqual([]);
		}
	}

	async getEvents (campaignId: string, limit = 500): Promise<any[]> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/events?afterSequence=0&limit=${limit}`, {
			headers: {"x-hub-protocol-version": "6"},
		});
		expect(response.ok()).toBe(true);
		return (await response.json()).events;
	}

	async getCampaignSnapshot (campaignId: string): Promise<any> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/snapshot`, {
			headers: {"x-hub-protocol-version": "3"},
		});
		expect(response.ok()).toBe(true);
		return (await response.json()).snapshot;
	}

	async waitForOutboxDrain ({token, timeout = 90_000}: {token: string; timeout?: number}): Promise<void> {
		await expect.poll(async () => {
			const response = await this.page.request.get("/api/metrics", {
				headers: {authorization: `Bearer ${token}`},
			});
			expect(response.ok()).toBe(true);
			const match = (await response.text()).match(/^hub_outbox_pending\s+(\d+)$/m);
			return Number(match?.[1] ?? -1);
		}, {timeout, intervals: [500, 1_000, 2_000]}).toBe(0);
	}

	async reserveGoldConcurrently ({campaignId, characterId, partyInventoryId, amount}: {campaignId: string; characterId: string; partyInventoryId: string; amount: number}): Promise<number[]> {
		const headers = await Promise.all([0, 1].map(() => this.getMutationHeaders()));
		const responses = await Promise.all(headers.map(header => this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/transfers`, {
			headers: header,
			data: {
				sourceKind: "character",
				sourceId: characterId,
				targetKind: "party_inventory",
				targetId: partyInventoryId,
				payload: {currency: {gp: amount}},
			},
		})));
		return responses.map(response => response.status()).sort();
	}

	async getProjectionPolicy (characterId: string): Promise<any> {
		const response = await this.page.request.get(`/api/characters/${encodeURIComponent(characterId)}/projection-policy`, {
			headers: {"x-hub-protocol-version": "3"},
		});
		expect(response.ok()).toBe(true);
		return response.json();
	}

	async setProjectionPolicyRaw (
		{characterId, policy, expectedProjectionRevision}: {characterId: string; policy: any; expectedProjectionRevision: number},
	): Promise<{status: number; body: any}> {
		const response = await this.page.request.put(`/api/characters/${encodeURIComponent(characterId)}/projection-policy`, {
			headers: await this.getMutationHeaders(),
			data: {policy, expectedProjectionRevision},
		});
		return {status: response.status(), body: await response.json()};
	}

	async setProjectionPolicy (
		args: {characterId: string; policy: any; expectedProjectionRevision: number},
	): Promise<any> {
		const result = await this.setProjectionPolicyRaw(args);
		expect(result.status).toBe(200);
		return result.body;
	}

	private async openSharingControls (): Promise<Locator> {
		const sharing = this.page.locator(".charsheet__sharing");
		const toggle = sharing.locator("#charsheet-sharing-toggle");
		await expect(toggle).toBeVisible();
		await expect(toggle).toHaveAttribute("aria-controls", "charsheet-sharing-content");
		if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(sharing.locator("#charsheet-sharing-content")).toBeVisible();
		return sharing;
	}

	async expectSharingInitiallyCollapsed (): Promise<void> {
		await expect(this.page.locator("#charsheet-sharing-toggle")).toHaveAttribute("aria-expanded", "false");
		await expect(this.page.locator("#charsheet-sharing-content")).toBeHidden();
	}

	/**
	 * Drive the real sharing controls and the real Save button.
	 *
	 * Direct API helpers cannot cover this: they attach their own mutation headers, so a
	 * client that forgets CSRF/idempotency still passes. Only clicking Save exercises the
	 * request the browser actually sends.
	 */
	async changeSharingPresetAndSave ({preset, expectPreviewText}: {preset: string; expectPreviewText: string}): Promise<void> {
		const sharing = await this.openSharingControls();
		await sharing.locator(`input[name='charsheet-sharing-preset'][value='${preset}']`).check();
		await sharing.locator(".charsheet__sharing-save").click();
		await expect(sharing.locator(".charsheet__sharing-feedback--success")).toHaveText("Sharing settings saved.");
		await expect(sharing.locator(".charsheet__sharing-preview")).toContainText(expectPreviewText);
	}

	/** Set one field to "Show instead" and save, exercising the generated typed controls. */
	async replaceSharedFieldAndSave ({field, expectPreviewText}: {field: string; expectPreviewText: string}): Promise<void> {
		const sharing = this.page.locator(".charsheet__sharing");
		await this.openSharingField(field);
		await sharing.locator(`input[name='charsheet-sharing-${field}'][value='replace']`).check();
		await expect(sharing.locator(".charsheet__sharing-replacement").first()).toBeVisible();
		await sharing.locator(".charsheet__sharing-save").click();
		await expect(sharing.locator(".charsheet__sharing-feedback--success")).toHaveText("Sharing settings saved.");
		await expect(sharing.locator(".charsheet__sharing-preview")).toContainText(expectPreviewText);
	}

	async openSharingField (field: string): Promise<void> {
		await this.openSharingControls();
		for (const key of ["advanced", `field-${field}`]) {
			const section = this.page.locator(`#charsheet-sharing-section-${key}`);
			await expect(section).toBeVisible();
			if (!await section.evaluate(element => (element as HTMLDetailsElement).open)) {
				await section.locator(":scope > summary").press("Enter");
			}
			await expect(section).toHaveAttribute("open", "");
		}
	}

	async expectSharingDraftSurvivesDisclosures (): Promise<void> {
		const sharing = this.page.locator(".charsheet__sharing");
		const advanced = sharing.locator("#charsheet-sharing-section-advanced");
		await expect(advanced).not.toHaveAttribute("open", "");
		await expect(advanced.locator(":scope > summary")).toHaveCSS("display", "list-item");
		await expect(advanced.locator(":scope > summary")).toHaveCSS("list-style-type", "disclosure-closed");
		await this.openSharingField("hp");
		await expect(advanced.locator(":scope > summary")).toHaveCSS("list-style-type", "disclosure-open");
		const replace = sharing.locator("#charsheet-sharing-hp-replace");
		await replace.check();
		await expect(replace).toBeFocused();
		const state = sharing.locator("#charsheet-sharing-hp-state");
		await state.fill("Unsaved steady");
		await this.page.evaluate(() => (window as any).charSheet._campaign.render());
		await expect(state).toBeFocused();
		await expect(state).toHaveValue("Unsaved steady");

		const toggle = sharing.locator("#charsheet-sharing-toggle");
		await toggle.press(" ");
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(state).toBeHidden();
		await this.page.evaluate(() => (window as any).charSheet._campaign.render());
		await expect(toggle).toHaveAttribute("aria-expanded", "false");
		await expect(toggle).toBeFocused();
		await toggle.press("Enter");
		await expect(toggle).toHaveAttribute("aria-expanded", "true");
		await expect(state).toHaveValue("Unsaved steady");
		await expect(advanced).toHaveAttribute("open", "");

		const field = sharing.locator("#charsheet-sharing-section-field-hp");
		await field.locator(":scope > summary").press("Enter");
		await expect(state).toBeHidden();
		await expect(field.locator(":scope > summary")).toBeFocused();
		await advanced.locator(":scope > summary").press("Enter");
		await expect(advanced).not.toHaveAttribute("open", "");
		await advanced.locator(":scope > summary").press("Enter");
		await expect(field).not.toHaveAttribute("open", "");
		await this.openSharingField("hp");
		await expect(state).toHaveValue("Unsaved steady");

		const preset = sharing.locator("#charsheet-sharing-preset-open");
		await preset.check();
		await expect(preset).toBeFocused();
		await expect(advanced).toHaveAttribute("open", "");
		await expect(field).toHaveAttribute("open", "");
		await expect(state).toHaveValue("Unsaved steady");
		for (const key of ["basic", "preview"]) {
			const section = sharing.locator(`#charsheet-sharing-section-${key}`);
			await section.locator(":scope > summary").press("Enter");
			await expect(section).not.toHaveAttribute("open", "");
			await section.locator(":scope > summary").press("Enter");
			await expect(section).toHaveAttribute("open", "");
		}
		await expect(state).toHaveValue("Unsaved steady");
	}

	async waitForSharingReady (): Promise<void> {
		await this.openSharingControls();
		await expect(this.page.locator("#charsheet-sharing-section-advanced")).toBeVisible();
		await expect(this.page.locator("#charsheet-sharing-save")).toBeEnabled();
		await expect.poll(() => this.page.evaluate(() => {
			const sheet = (window as any).charSheet;
			return !!sheet && !sheet._characterRepository?.hasPendingWrites?.();
		})).toBe(true);
	}

	async openLocalEntryAction ({campaignId, action}: {campaignId: string; action: "create" | "open" | "import"}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const labels = {create: "Create local character", open: "Open local sheet", import: "Import character JSON"};
		await this.openBringExistingCharacter();
		const navigation = this.page.getByRole("navigation", {name: "Local character actions"});
		await expect(navigation).toBeVisible();
		await this.page.getByRole("link", {name: labels[action], exact: true}).click();
		await waitForToolsLoaded(this.page);
		await expect(this.page.locator(".charsheet__campaign-authority--local")).toHaveText("Local authority");
		const url = new URL(this.page.url());
		expect(url.searchParams.get("local")).toBe("1");
		expect(url.searchParams.has("hubCampaign")).toBe(false);
		expect(url.searchParams.has("localAction")).toBe(false);
		expect(await this.page.evaluate(() => (window as any).charSheet._isHubCharacter)).toBe(false);
		if (action === "create") await expect(this.page.locator("#charsheet-tab-builder")).toBeVisible();
		if (action === "import") {
			await expect(this.page.locator(".charsheet__import-info")).toBeVisible();
			await expect(this.page.locator(".ve-ui-modal__overlay input[type=file]")).toBeVisible();
		}
	}

	/**
	 * The owner's sharing controls must be usable without reading JSON or ids, and the
	 * preview must reflect the server's own peer profile.
	 */
	async expectSharingControls ({previewText}: {previewText: string}): Promise<void> {
		const sharing = await this.openSharingControls();
		await expect(sharing.locator(".charsheet__sharing-presets legend")).toHaveText("Sharing level");
		await expect(sharing.locator("input[name='charsheet-sharing-preset'][value='minimal']")).toBeChecked();
		await expect(sharing.locator(".charsheet__sharing-preview")).toContainText(previewText);
		// Nothing on screen exposes the raw policy shape or an internal identifier.
		const text = (await sharing.innerText()).toLowerCase();
		expect(text).not.toContain("\"mode\"");
		expect(text).not.toContain("projectionrevision");
	}

	async expectSavedSharingPreview ({
		sharedText,
		replacedText,
		omittedText,
	}: {
		sharedText: string;
		replacedText: string;
		omittedText: string;
	}): Promise<void> {
		const sharing = await this.openSharingControls();
		const preview = sharing.locator(".charsheet__sharing-preview");
		await expect(preview).toContainText(sharedText);
		await expect(preview.locator(".charsheet__sharing-preview-status--replace")).toHaveText("Shown instead");
		await expect(preview.locator(".charsheet__sharing-preview-status--replace").locator("xpath=..")).toContainText(replacedText);
		await expect(preview.locator(".charsheet__sharing-preview-omitted")).toContainText(omittedText);
	}

	async expectSharedProfile ({
		campaignId,
		characterName,
		expectedText,
		forbiddenText = [],
	}: {
		campaignId: string;
		characterName: string;
		expectedText: string[];
		forbiddenText?: string[];
	}): Promise<void> {
		await this.page.setViewportSize({width: 390, height: 844});
		await this.gotoCampaign(campaignId);
		const details = this.page.locator("#campaign-party-roster .hub-shared-profile").filter({hasText: characterName}).first();
		const summary = details.locator(":scope > summary");
		await expect(summary).toBeVisible();
		await expect(summary).toContainText("View shared profile");
		await expect(details.locator("a[href*='charactersheet.html']")).toHaveCount(0);
		await summary.focus();
		await summary.press("Enter");
		await expect(details).toHaveAttribute("open", "");
		for (const text of expectedText) await expect(details.locator(".hub-shared-profile__body")).toContainText(text);
		for (const text of forbiddenText) await expect(details.locator(".hub-shared-profile__body")).not.toContainText(text);
		const audit = await details.evaluate(element => {
			const summaryRect = element.querySelector("summary")!.getBoundingClientRect();
			return {
				clientWidth: document.documentElement.clientWidth,
				scrollWidth: document.documentElement.scrollWidth,
				summaryHeight: summaryRect.height,
			};
		});
		expect(audit.scrollWidth).toBeLessThanOrEqual(audit.clientWidth);
		expect(audit.summaryHeight).toBeGreaterThanOrEqual(44);
		await this.page.setViewportSize({width: 1280, height: 720});
	}

	/**
	 * The raw ADR 0011 authorization envelope for a character, read at the current client protocol: ADR 0023
	 * answers an older-protocol owner/DM read of a document with named-modifier v2 history with 426.
	 */
	async getCharacterProjection (characterId: string): Promise<any> {
		const response = await this.page.request.get(`/api/characters/${encodeURIComponent(characterId)}`, {
			headers: {"x-hub-protocol-version": HUB_PROTOCOL_VERSION},
		});
		expect(response.ok(), `Character read failed with HTTP ${response.status()}: ${await response.text()}`).toBe(true);
		return (await response.json()).projection;
	}

	async getCharacter (characterId: string): Promise<any> {
		const projection = await this.getCharacterProjection(characterId);
		expect(["owner_truth", "dm_truth"]).toContain(projection.kind);
		return projection.character;
	}

	async openCharacterSheet ({campaignId, characterId, name}: {campaignId: string; characterId: string; name: string}): Promise<void> {
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?id=${encodeURIComponent(characterId)}&hubCampaign=${encodeURIComponent(campaignId)}`,
			name,
		});
	}

	async selectCharacterOnSheet ({characterId, name}: {characterId: string; name: string}): Promise<void> {
		await this.page.locator("#charsheet-sel-character").selectOption(characterId);
		await expect(this.page.locator("#charsheet-ipt-name")).toHaveValue(name);
	}

	async waitForCharacterRealtimeLive (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => (window as any).charSheet?._hubRealtime?._active?.client?.getConnectionState?.().state),
			{timeout: 15_000},
		).toBe("live");
	}

	async expectSheetMembershipRole (role: "co_dm" | "player"): Promise<void> {
		await expect.poll(() => this.page.evaluate(() => (window as any).charSheet?._hubContext?.membership?.role)).toBe(role);
	}

	async openRollHistory (): Promise<void> {
		const panel = this.page.locator(".charsheet__roll-history-wrapper");
		if (!await panel.evaluate(element => element.classList.contains("charsheet__roll-history--open"))) {
			await this.page.locator("#charsheet-btn-rolllog").click();
		}
		await expect(panel).toHaveClass(/charsheet__roll-history--open/);
		await expect(panel.getByRole("button", {name: "Clear all"})).toHaveCount(0);
	}

	async rollInitiativeForHistory (expectedCount: number): Promise<void> {
		await this.waitForCharacterRealtimeLive();
		await expect(this.page.locator("#charsheet-roll-history-visibility")).toBeEnabled();
		await this.page.locator("#charsheet-box-initiative").click();
		await this.expectRetainedRollCount(expectedCount);
	}

	async rollInitiativeWithUnconfirmedHistory (): Promise<void> {
		await this.waitForCharacterRealtimeLive();
		await this.page.locator("#charsheet-box-initiative").click();
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='unconfirmed']")).toHaveCount(1);
	}

	async rollInitiativeOfflineForHistory (): Promise<void> {
		allowOfflineHubRequests("rollInitiativeOfflineForHistory rolls while offline on purpose.");
		await this.page.context().setOffline(true);
		await this.page.locator("#charsheet-box-initiative").click();
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='unsynced']")).toHaveCount(1);
	}

	async reconnectRollHistory (): Promise<void> {
		await this.page.context().setOffline(false);
		await this.waitForCharacterRealtimeLive();
		await this.page.locator(".charsheet__roll-history").getByRole("button", {name: "Refresh", exact: true}).click();
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='unsynced']")).toHaveCount(1);
	}

	async retryRollHistoryByKeyboard (expectedCount: number): Promise<void> {
		const retry = this.page.getByRole("button", {name: "Check history / Retry", exact: true});
		await retry.focus();
		await this.page.keyboard.press("Enter");
		await this.expectRetainedRollCount(expectedCount);
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='synced']:focus")).toHaveCount(1);
	}

	async expectRetainedRollCount (count: number): Promise<void> {
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='synced']")).toHaveCount(count);
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='sending']")).toHaveCount(0);
		await expect(this.page.locator(".charsheet__roll-history-entry[data-roll-sync-state='unconfirmed']")).toHaveCount(0);
	}

	async expectPersonalRollHistoryDenied ({campaignId, characterId}: {campaignId: string; characterId: string}): Promise<void> {
		const response = await this.page.request.get(`/api/campaigns/${campaignId}/characters/${characterId}/roll-history`, {headers: {"x-hub-protocol-version": "6"}});
		expect(response.status()).toBe(404);
		expect(JSON.stringify(await response.json())).not.toContain("formula");
	}

	watchRollHistoryTraffic (characterId: string): {requests: string[]; writePaths: string[][]; stop: () => void} {
		const requests: string[] = [];
		const writePaths: string[][] = [];
		const listener = (request: Request) => {
			const url = new URL(request.url());
			if (request.method() === "POST" && url.pathname.endsWith("/rolls")) requests.push("roll");
			if (request.method() === "PATCH" && url.pathname === `/api/characters/${characterId}`) {
				requests.push("character-write");
				writePaths.push((request.postDataJSON()?.patches || []).map((operation: {path: string}) => operation.path));
			}
			if (request.method() !== "GET" && url.pathname.startsWith(`/api/characters/${characterId}/lease`)) requests.push("lease");
			if (url.pathname.endsWith("/roll-history")) requests.push("history-read");
		};
		this.page.on("request", listener);
		return {requests, writePaths, stop: () => this.page.off("request", listener)};
	}

	async expectRollHistoryResponsive (): Promise<void> {
		await this.page.setViewportSize({width: 390, height: 844});
		const panel = this.page.locator(".charsheet__roll-history");
		await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().right))).toBe(390);
		const measure = await panel.evaluate(element => {
			if (!(element instanceof HTMLElement)) throw new Error("Roll History panel is not an HTML element.");
			return {width: element.offsetWidth, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth};
		});
		expect(measure.width).toBeLessThanOrEqual(390);
		expect(measure.scrollWidth).toBeLessThanOrEqual(measure.clientWidth);
		await expect(panel.getByRole("button", {name: "Refresh", exact: true})).toBeVisible();
		await this.page.setViewportSize({width: 1280, height: 720});
	}

	async captureRollHistoryReview (outputPath: (name: string) => string): Promise<void> {
		const panel = this.page.locator(".charsheet__roll-history");
		for (const theme of ["day", "night"]) {
			await this.page.evaluate(theme => {
				const switcher = (window as any).styleSwitcher;
				if (!switcher) throw new Error("Theme switcher is unavailable.");
				switcher.setTemporaryTheme(theme);
			}, theme);
			for (const width of [1280, 390]) {
				await this.page.setViewportSize({width, height: 844});
				await expect.poll(() => panel.evaluate(element => Math.round(element.getBoundingClientRect().right))).toBe(width);
				await panel.screenshot({path: outputPath(`roll-history-${theme}-${width}.png`)});
			}
		}
		await panel.getByRole("button", {name: "Refresh", exact: true}).focus();
		await this.page.keyboard.press("Escape");
		await expect(this.page.locator("#charsheet-btn-rolllog")).toBeFocused();
		await expect(this.page.locator(".charsheet__roll-history-wrapper")).toHaveJSProperty("inert", true);
		await this.openRollHistory();
	}

	async waitForPeerTargetingReady (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => (window as any).charSheet?._peerTargeting?._hasCapability?.() === true),
			{timeout: 15_000},
		).toBe(true);
	}

	async enableReviewedMultiTargetFixture ({campaignId, secret}: {campaignId: string; secret: string}): Promise<void> {
		const response = await this.page.request.post("/auth/__test/multi-target-campaign", {
			headers: {"x-hub-test-auth": secret}, data: {campaignId},
		});
		expect(response.ok(), await response.text()).toBe(true);
	}

	async prepareReviewedMultiTargetSpellFixture (): Promise<void> {
		await this.page.evaluate(async () => {
			const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
			if (!sheet || !await sheet._pRefreshHubRules() || !sheet._peerTargeting?._hasMultiCapability()) {
				throw new Error("Reviewed multi-target fixture capability is unavailable.");
			}

			sheet._peerTargeting._fnResolveMultiTargetSpell = ({spell}) => spell?.name === "Cure Wounds"
				? {
					sourceEntity: {type: "ability", uid: "shared restoration|tst", version: "tst-v1"},
					effectTemplateId: "ability.shared-restoration.heal", choice: {amount: 4},
				}
				: null;
		});
	}

	async refreshProductionMultiTargetCapability (): Promise<void> {
		await this.page.evaluate(async () => {
			const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
			if (!sheet || !await sheet._pRefreshHubRules() || !sheet._peerTargeting?._hasMultiCapability()) {
				throw new Error("Production multi-target capability is unavailable in the isolated test campaign.");
			}
		});
	}

	private async waitForSettledProductionTargeting (resourceKind: "multi" | "feature_use" | "spell_slot"): Promise<void> {
		const campaignId = await this.page.evaluate(() => (window as MultiTargetSheetFixtureHost).charSheet?._hubCampaignId);
		if (!campaignId) throw new Error("Production targeting requires an installed campaign scope.");
		const snapshotResponse = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/snapshot`, {
			headers: {"x-hub-protocol-version": "6"},
		});
		expect(snapshotResponse.ok(), await snapshotResponse.text()).toBe(true);
		const snapshot: {snapshot: {lastSequence: number}} = await snapshotResponse.json();
		const sequence = snapshot.snapshot.lastSequence;
		expect(Number.isSafeInteger(sequence) && sequence >= 0).toBe(true);
		await expect.poll(() => this.page.evaluate(({sequence, resourceKind}) => {
			const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
			const targeting = sheet?._peerTargeting;
			const characterId = sheet?._currentCharacterId;
			return (resourceKind === "multi" ? targeting?._hasMultiCapability() : targeting?._hasCapability(resourceKind)) === true
				&& !targeting._isSuspended && !targeting._isAuthorityRevalidating
				&& !sheet?._isHubOperationAuthorityPending && !sheet?._isHubContextRefreshing
				&& (sheet?._hubRealtime?._active?.client?._lastSequence ?? -1) >= sequence
				&& !!characterId && !sheet?._characterRepository?.hasPendingResync(characterId)
				&& !sheet?._characterRepository?.getSaveBlock(characterId);
		}, {sequence, resourceKind}), {timeout: 15_000}).toBe(true);
	}

	async saveOrdinaryLayOnHandsAcquisition ({characterId, name}: {characterId: string; name: string}): Promise<{featureId: string; resourceId: string}> {
		const prior = await this.getCharacter(characterId);
		expect(prior.data.classes).toEqual(expect.arrayContaining([expect.objectContaining({name: "Paladin", source: "XPHB", level: 1})]));
		const input = this.page.locator("#charsheet-ipt-name");
		await input.fill(name);
		await this.page.evaluate(() => {
			const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
			if (!sheet) throw new Error("Campaign character is unavailable.");
			sheet._renderCharacter();
		});
		await expect(input).toHaveValue(name);
		const [response] = await Promise.all([
			this.page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/characters/${characterId}`),
			input.press("Tab"),
		]);
		expect(response.ok(), await response.text()).toBe(true);
		const canonical = await this.getCharacter(characterId);
		expect(canonical.data.name).toBe(name);
		const feature = canonical.data.features.find((entry: {name: string; source: string}) => entry.name === "Lay on Hands" && entry.source === "XPHB");
		expect(feature).toMatchObject({className: "Paladin", classSource: "XPHB", level: 1, uses: {current: 5, max: 5}});
		const resource = canonical.data.resources.find((entry: {id: string}) => entry.id === feature.resourceId);
		expect(resource).toMatchObject({featureId: feature.id, current: 5, max: 5});
		expect(canonical.data.resources.filter((entry: {featureId: string}) => entry.featureId === feature.id)).toHaveLength(1);
		expect(resource.id).toBeTruthy();
		return {featureId: feature.id, resourceId: resource.id};
	}

	async useProductionLayOnHands ({featureId, amount, targetName, surface = "features"}: {featureId: string; amount: number; targetName: string; surface?: "features" | "combat"}): Promise<void> {
		await this.waitForSettledProductionTargeting("feature_use");
		if (surface === "combat") {
			await this.page.locator('a[href="#charsheet-tab-combat"]').click();
			// Combat cards are keyed by the feature's name/source slug, not its id.
			const use = this.page.locator('#charsheet-combat-actions .charsheet__combat-action-use[data-action-id="lay-on-hands-xphb"]');
			await expect(use).toBeEnabled();
			await use.click();
		} else {
			await this.page.locator('a[href="#charsheet-tab-features"]').click();
			const feature = this.page.locator(`.charsheet__feature[data-feature-id="${featureId}"]`);
			await expect(feature).toContainText("Lay on Hands");
			await feature.locator(".charsheet__feature-use").click();
		}
		const amountDialog = this.page.getByRole("dialog", {name: "Lay on Hands: healing only", exact: true});
		await expect(amountDialog).toBeVisible();
		await expect(amountDialog.getByText("Choose HP to restore", {exact: false})).toBeVisible();
		await expect(amountDialog).toContainText("spending the same number of Lay on Hands points");
		await expect(amountDialog).toContainText("not checked by the server");
		await expect(amountDialog).toContainText("No points are reserved");
		await expect(amountDialog).toContainText("condition removal are not supported");
		await amountDialog.locator("input").fill(String(amount));
		await amountDialog.getByRole("button", {name: "OK", exact: true}).click();
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toContainText("not checked by the server");
		await expect(picker).toContainText("consent do not prove eligibility");
		const response = this.page.waitForResponse(response => response.request().method() === "POST" && /\/actions$/.test(new URL(response.url()).pathname));
		await picker.getByRole("button", {name: `Request Lay on Hands for ${targetName}`, exact: true}).click();
		const created = await response;
		expect(created.status(), await created.text()).toBe(201);
		await expect(picker).toBeHidden();
	}

	async castProductionMassHealingWord (targetRefs: string[]): Promise<MultiTargetView> {
		await this.waitForSettledProductionTargeting("multi");
		await this.page.locator('a[href="#charsheet-tab-spells"]').click({timeout: 15_000});
		const spell = this.page.locator(".charsheet__spell-item").filter({hasText: "Mass Healing Word"}).first();
		await expect(spell).toBeVisible();
		await spell.locator(".charsheet__spell-cast").click({timeout: 15_000});
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toBeVisible();
		await expect(picker).toContainText("Choose 1–6");
		await expect(picker).toContainText("No cost is reserved or spent");
		await expect(picker).toContainText("not checked by the server");
		await expect(picker).toContainText("consent do not prove eligibility");
		await expect(picker.getByText("A5 Hub Healing Word/Mass Healing Word convention:", {exact: false})).toBeVisible();
		await expect(picker).toContainText("selected dice expression's minimum");
		for (const targetRef of targetRefs) await picker.locator(`input[data-hub-target-ref="${targetRef}"]`).check({timeout: 15_000});
		const response = this.page.waitForResponse(response => response.request().method() === "POST" && /\/multi-target-operations$/.test(new URL(response.url()).pathname));
		await picker.getByRole("button", {name: "Send requests", exact: true}).click();
		const created = await response;
		expect(created.status(), await created.text()).toBe(201);
		await expect(picker).toBeHidden();
		return (await created.json()).operation;
	}

	async castProductionReviewedMultiTargetSpell ({spellName, maxTargets, targetRefs, tableRules}: {spellName: string; maxTargets: number; targetRefs: string[]; tableRules: string[]}): Promise<MultiTargetView> {
		await this.waitForSettledProductionTargeting("multi");
		await this.page.locator('a[href="#charsheet-tab-spells"]').click({timeout: 15_000});
		const spell = this.page.locator(".charsheet__spell-item").filter({hasText: spellName}).first();
		await expect(spell).toBeVisible();
		await spell.locator(".charsheet__spell-cast").click({timeout: 15_000});
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toBeVisible();
		await expect(picker).toContainText(`Choose 1–${maxTargets}`);
		await expect(picker).toContainText("No cost is reserved or spent");
		for (const text of tableRules) await expect(picker).toContainText(text);
		for (const targetRef of targetRefs) await picker.locator(`input[data-hub-target-ref="${targetRef}"]`).check({timeout: 15_000});
		const response = this.page.waitForResponse(response => response.request().method() === "POST" && /\/multi-target-operations$/.test(new URL(response.url()).pathname));
		await picker.getByRole("button", {name: "Send requests", exact: true}).click();
		const created = await response;
		expect(created.status(), await created.text()).toBe(201);
		await expect(picker).toBeHidden();
		return (await created.json()).operation;
	}

	async expectHealingTableBoundary ({operationId = null, incoming = false, phb = false}: {operationId?: string | null; incoming?: boolean; phb?: boolean} = {}): Promise<void> {
		const root = this.page.locator(incoming ? "#charsheet-hub-effects" : "#charsheet-peer-targeting");
		const card = operationId ? root.locator(`article[data-hub-action-id="${operationId}"]`) : root;
		await expect(card).toContainText("not checked by the server");
		await expect(card).toContainText("consent do not prove eligibility");
		if (phb) await expect(card).toContainText("undead or constructs");
	}

	async getMultiTargetRefs (campaignId: string): Promise<Map<string, string>> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/character-projections`, {
			headers: {"x-hub-protocol-version": "6"},
		});
		expect(response.ok(), await response.text()).toBe(true);
		const body: {roster: Array<{characterId: string; targetRef?: string}>} = await response.json();
		return new Map(body.roster.filter(entry => entry.targetRef).map(entry => [entry.characterId, entry.targetRef!]));
	}

	async castReviewedMultiTargetFixture (targetRefs: string[]): Promise<MultiTargetView> {
		await this.page.locator('a[href="#charsheet-tab-spells"]').click();
		const spell = this.page.locator(".charsheet__spell-item").filter({hasText: "Cure Wounds"}).first();
		await spell.locator(".charsheet__spell-cast").click();
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toBeVisible();
		await expect(picker).toContainText("No cost is reserved or spent");
		for (const targetRef of targetRefs) await picker.locator(`input[data-hub-target-ref="${targetRef}"]`).check();
		const response = this.page.waitForResponse(response => response.request().method() === "POST" && /\/multi-target-operations$/.test(new URL(response.url()).pathname));
		await picker.getByRole("button", {name: "Send requests", exact: true}).click();
		const created = await response;
		expect(created.status(), await created.text()).toBe(201);
		await expect(picker).toBeHidden();
		const body: {operation: MultiTargetView} = await created.json();
		return body.operation;
	}

	async getMultiTargetDetail ({campaignId, operationId}: {campaignId: string; operationId: string}): Promise<MultiTargetView> {
		const response = await this.page.request.get(`/api/campaigns/${campaignId}/multi-target-operations/${operationId}`, {
			headers: {"x-hub-protocol-version": "6"},
		});
		expect(response.ok(), await response.text()).toBe(true);
		const body: {operation: MultiTargetView} = await response.json();
		return body.operation;
	}

	async getMultiTargetInbox (campaignId: string): Promise<Array<{operationId: string; invitationId: string; targetRef?: string; status: string}>> {
		const response = await this.page.request.get(`/api/campaigns/${campaignId}/multi-target-operations/inbox?mode=recovery&limit=100`, {
			headers: {"x-hub-protocol-version": "6"},
		});
		expect(response.ok(), await response.text()).toBe(true);
		return (await response.json()).invitations;
	}

	async resolveMultiTargetInvitation ({operationId, invitationId, decision}: {operationId: string; invitationId: string; decision: "Approve" | "Reject"}): Promise<void> {
		const card = this.page.locator(`#charsheet-hub-effects article[data-hub-action-id="multi:${operationId}:${invitationId}"]`);
		await expect(card).toBeVisible();
		const control = card.getByRole("button", {name: new RegExp(`^${decision} `)});
		await control.click();
		await expect(control).toBeHidden();
	}

	async finalizeMultiTargetSubset ({operationId, invitationIds}: {operationId: string; invitationIds: string[]}): Promise<void> {
		const card = this.page.locator(`#charsheet-peer-targeting article[data-hub-action-id="${operationId}"]`);
		// Actionable as soon as one candidate approves, even while other owners are still collecting.
		await expect(card).toHaveClass(/charsheet__peer-action--actionable/);
		await expect(card).toContainText("Choose recipients, then apply");
		for (const checkbox of await card.locator("input[data-hub-invitation-id]").all()) {
			const id = await checkbox.getAttribute("data-hub-invitation-id");
			await checkbox.setChecked(id != null && invitationIds.includes(id));
		}
		const apply = card.locator(`button[data-hub-peer-focus-key="finalize:${operationId}"]`);
		await expect(apply).toHaveText(new RegExp(`^Apply .+ to ${invitationIds.length} selected$`));
		await apply.click();
		// The pre-apply hint also says "applied", so wait for the operation state line itself.
		await expect(card.locator(".charsheet__peer-action-state")).toHaveText(/^applied · source cost consumed$/);
		await expect(card).not.toHaveClass(/charsheet__peer-action--actionable/);
	}

	async refreshMultiTargetRequests (): Promise<void> {
		await this.page.locator("#charsheet-peer-targeting").getByRole("button", {name: "Refresh requests", exact: true}).click();
	}

	async expectCharacterSheetHp (hp: number): Promise<void> {
		await expect(this.page.locator("#charsheet-ipt-hp-current")).toHaveValue(String(hp)).catch(async error => {
			const diagnostics = await this.page.evaluate(() => {
				const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
				const characterId = sheet?._currentCharacterId;
				return {
					characterId,
					pendingAuthority: sheet?._isHubOperationAuthorityPending,
					authorityGeneration: sheet?._hubOperationAuthorityGeneration,
					coordinatorAuthorityGeneration: sheet?._hubRealtime?.getAuthorityGeneration(),
					rulesRefreshBlocked: sheet?._hubRulesRefreshBlocked,
					contextRefreshing: sheet?._isHubContextRefreshing,
					connection: sheet?._hubRealtime?._active?.client?.getConnectionState(),
					pendingResync: characterId && sheet?._characterRepository?.hasPendingResync(characterId),
					saveBlock: characterId && sheet?._characterRepository?.getSaveBlock(characterId),
					liveCoverage: characterId && sheet?._characterRepository?._getCoverageBook(characterId).live,
					trackCoverage: characterId && Object.fromEntries(Object.entries(sheet?._characterRepository?._buildReconciliationTracks({canonicalId: characterId}) || {}).map(([name, track]) => [name, track.coverage])),
					historyFloor: characterId && sheet?._characterRepository?._getResyncFloorSequence(characterId),
					pendingLegs: characterId && sheet?._characterRepository?._pendingResync.get(characterId)?.map(({sequence, resultingCharacterRevision, changed}) => ({sequence, resultingCharacterRevision, changed})),
				};
			});
			console.error("Open Sheet convergence failed:", JSON.stringify(diagnostics));
			throw error;
		});
	}

	async openCharacterSheetFromCampaign ({campaignId, characterId, name}: {campaignId: string; characterId: string; name: string}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.page.locator(`a[href="charactersheet.html?id=${characterId}&hubCampaign=${campaignId}"]`).first().click();
		await this.page.waitForURL(/\/charactersheet\.html\?/, {waitUntil: "commit"});
		// A fresh context loads the sheet's static data before it reads the Hub character, which can take longer
		// than the default expect timeout; wait for initialization like `_gotoCharacterSheetAndWaitForName`.
		await waitForToolsLoaded(this.page);
		await expect(this.page.locator("#charsheet-ipt-name")).toHaveValue(name, {timeout: 15_000});
		await this.waitForCharacterRealtimeLive();
	}

	async expectPeerTargetingUnavailable (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => {
				const targeting = (window as any).charSheet?._peerTargeting;
				return {
					hasCapability: targeting?._hasCapability?.() === true,
					phbSupported: targeting?.isSupportedSpellCast?.({
						spell: {name: "Cure Wounds", source: "PHB", level: 1},
						selectedSlot: {level: 1},
					}) === true,
					xphbSupported: targeting?.isSupportedSpellCast?.({
						spell: {name: "Cure Wounds", source: "XPHB", level: 1},
						selectedSlot: {level: 1},
					}) === true,
				};
			}),
			{timeout: 15_000},
		).toEqual({hasCapability: false, phbSupported: false, xphbSupported: false});
	}

	/** DEC-TARGET-POLICY: the open Sheet offers peer targeting for a supported spell and shows no DM-Off note. */
	async expectPeerSpellTargetingOffered ({spellName, source, level = 1}: {spellName: string; source: string; level?: number}): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(({name, source, level}) => {
				const targeting = (window as any).charSheet?._peerTargeting;
				return {
					hasCapability: targeting?._hasCapability?.() === true,
					supported: targeting?.isSupportedSpellCast?.({spell: {name, source, level}, selectedSlot: {level}}) === true,
					isDmPolicyOff: targeting?._isDmPolicyOff?.() === true,
				};
			}, {name: spellName, source, level}),
			{timeout: 20_000},
		).toEqual({hasCapability: true, supported: true, isDmPolicyOff: false});
		await expect(this.page.locator("#charsheet-peer-targeting .charsheet__peer-action-policy")).toHaveCount(0);
	}

	/** DEC-TARGET-POLICY: after the DM turns targeting Off, the open Sheet withdraws the offer and explains why. */
	async expectPeerSpellTargetingWithdrawnByDm ({spellName, source, level = 1}: {spellName: string; source: string; level?: number}): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(({name, source, level}) => {
				const targeting = (window as any).charSheet?._peerTargeting;
				return {
					hasCapability: targeting?._hasCapability?.() === true,
					supported: targeting?.isSupportedSpellCast?.({spell: {name, source, level}, selectedSlot: {level}}) === true,
					isDmPolicyOff: targeting?._isDmPolicyOff?.() === true,
				};
			}, {name: spellName, source, level}),
			{timeout: 20_000},
		).toEqual({hasCapability: false, supported: false, isDmPolicyOff: true});
		const note = this.page.locator("#charsheet-peer-targeting .charsheet__peer-action-policy");
		await expect(note).toBeVisible();
		await expect(note).toHaveText("The DM has turned off peer targeting for this campaign. New requests to other characters are unavailable; pending requests will not apply and spend none of your resources.");
	}

	/** Propose a singular peer spell straight to the BFF with the caster's session, Origin, CSRF and protocol 6. */
	async proposePeerSpellViaApi ({
		campaignId,
		sourceCharacterId,
		sourceEntity,
		effectTemplateId,
		castLevel,
		targetRef,
		rulesVersionId,
	}: {
		campaignId: string;
		sourceCharacterId: string;
		sourceEntity: {type: "spell"; uid: string; version: string};
		effectTemplateId: string;
		castLevel: number;
		targetRef: string;
		rulesVersionId: string;
	}): Promise<{status: number; body: any}> {
		const commandId = crypto.randomUUID();
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/actions`, {
			headers: {
				...await this.getMutationHeaders(),
				"x-hub-protocol-version": "6",
				"idempotency-key": commandId,
			},
			data: {
				contractVersion: 1,
				commandId,
				sourceCharacterId,
				sourceEntity,
				effectTemplateId,
				choice: {castLevel},
				targetRef,
				rulesVersionId,
			},
		});
		return {status: response.status(), body: await response.json()};
	}

	async getOutgoingPeerActions ({campaignId, characterId}: {campaignId: string; characterId: string}): Promise<any[]> {
		const response = await this.page.request.get(
			`/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}/outgoing-actions`,
			{headers: {"x-hub-protocol-version": "6"}},
		);
		expect(response.ok(), await response.text()).toBe(true);
		return (await response.json()).actions;
	}

	async castSpellAtPeerTarget ({spellName, targetName, conditionName = null, tableRules = null}: {
		spellName: string;
		targetName: string;
		conditionName?: string | null;
		tableRules?: string[] | null;
	}): Promise<void> {
		await this.waitForSettledProductionTargeting("spell_slot");
		await this.page.locator('a[href="#charsheet-tab-spells"]').click();
		const spell = this.page.locator(".charsheet__spell-item").filter({hasText: spellName}).first();
		await expect(spell).toBeVisible();
		const castControl = spell.locator(".charsheet__spell-cast");
		await castControl.click();
		if (conditionName) {
			const effectDialog = this.page.getByRole("dialog", {name: `${spellName} — Choose Effect`});
			await expect(effectDialog).toBeVisible();
			for (const text of tableRules || []) await expect(effectDialog).toContainText(text);
			await effectDialog.getByRole("button", {name: `End ${conditionName} with ${spellName}`, exact: true}).click();
			await expect(effectDialog).toBeHidden();
		}
		const picker = this.page.locator(".charsheet__peer-target-picker");
		await expect(picker).toBeVisible();
		const dialog = this.page.getByRole("dialog", {name: `Target ${spellName}`});
		await expect(dialog).toHaveAttribute("aria-modal", "true");
		if (tableRules) {
			for (const text of tableRules) await expect(picker).toContainText(text);
		} else if (spellName === "Cure Wounds") {
			await expect(picker).toContainText("within touch range");
			await expect(picker).toContainText("Hidden hit points and applicability are checked privately");
		} else {
			await expect(picker.getByText("A5 Hub Healing Word/Mass Healing Word convention:", {exact: false})).toBeVisible();
			await expect(picker).toContainText("not checked by the server");
			await expect(picker).toContainText("60-foot range");
			await expect(picker).toContainText("consent do not prove eligibility");
		}
		if ((await this.page.viewportSize())?.width === 390) {
			const box = await dialog.boundingBox();
			expect(box).not.toBeNull();
			expect(box!.x).toBeGreaterThanOrEqual(0);
			expect(box!.x + box!.width).toBeLessThanOrEqual(390);
		}
		const targetControl = picker.getByRole("button", {name: `Request ${spellName} for ${targetName}`});
		await targetControl.focus();
		await expect(targetControl).toBeFocused();
		await targetControl.press("Enter");
		await expect(picker).toBeHidden();
		await expect(castControl).toBeFocused();
		await expect.poll(
			() => this.page.evaluate(({expectedSpellName, expectedTargetName}) => {
				const targeting = (window as any).charSheet?._peerTargeting;
				return {
					outgoing: [...(targeting?._outgoing?.values?.() || [])]
						.map((action: any) => `${action.presentation?.effectLabel} -> ${action.presentation?.targetName}`),
					draftErrors: [...(targeting?._drafts?.values?.() || [])]
						.filter((draft: any) => draft.error)
						.map((draft: any) => ({code: draft.errorCode, message: draft.error})),
					expected: `${expectedSpellName} -> ${expectedTargetName}`,
				};
			}, {expectedSpellName: spellName, expectedTargetName: targetName}),
			{timeout: 20_000},
		).toMatchObject({
			outgoing: expect.arrayContaining([`${spellName} -> ${targetName}`]),
			draftErrors: [],
		});
	}

	async castSpellDuringTargetingRevalidation (options: {spellName: string; targetName: string}): Promise<void> {
		let release = () => {};
		const gate = new Promise<void>(resolve => { release = resolve; });
		const pattern = "**/api/campaigns/*/context";
		const handler = async (route: Route) => {
			await gate;
			await route.continue();
		};
		let releaseTimer: ReturnType<typeof setTimeout> | undefined;
		await this.page.route(pattern, handler);
		try {
			const requested = this.page.waitForRequest(request => new URL(request.url()).pathname.endsWith("/context"));
			await this.page.evaluate(() => {
				const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
				if (!sheet) throw new Error("Campaign character is unavailable.");
				void sheet._pRefreshHubRules();
			});
			await requested;
			await expect.poll(() => this.page.evaluate(() => {
				const sheet = (window as MultiTargetSheetFixtureHost).charSheet;
				return !!sheet?._isHubContextRefreshing && sheet?._peerTargeting?._isSuspended === true;
			})).toBe(true);
			releaseTimer = setTimeout(release, 2_000);
			await this.castSpellAtPeerTarget(options);
		} finally {
			if (releaseTimer) clearTimeout(releaseTimer);
			release();
			await this.page.unroute(pattern, handler);
		}
	}

	async resolveIncomingPeerSpell ({spellName, decision}: {spellName: string; decision: "Approve" | "Reject"}): Promise<void> {
		const approvals = this.page.locator("#charsheet-hub-effects");
		await expect.poll(
			() => this.page.evaluate(async expectedSpellName => {
				const sheet = (window as any).charSheet;
				const actions = await sheet?._hubCampaignContext?.api?.pListCharacterPendingActions?.({
					campaignId: sheet?._hubCampaignId,
					characterId: sheet?._currentCharacterId,
				});
				return {
					projected: (actions || []).map((action: any) => action.presentation?.effectLabel),
					rendered: [...(sheet?._hubEffects?._actions?.values?.() || [])]
						.map((action: any) => action.presentation?.effectLabel),
					expectedSpellName,
				};
			}, spellName),
			{timeout: 20_000},
		).toMatchObject({
			projected: expect.arrayContaining([spellName]),
			rendered: expect.arrayContaining([spellName]),
		});
		const control = approvals.getByRole("button", {name: new RegExp(`^${decision} ${spellName}`)}).last();
		await expect(control).toBeVisible();
		await control.click();
		await expect(control).toBeHidden({timeout: 20_000});
	}

	async expectOutgoingPeerSpellStatus ({
		spellName,
		targetName,
		status,
	}: {
		spellName: string;
		targetName: string;
		status: "applied" | "rejected" | "cancelled" | "expired" | "failed";
	}): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(({expectedSpellName, expectedTargetName}) => {
				const actions = [...((window as any).charSheet?._peerTargeting?._outgoing?.values?.() || [])];
				return actions
					.filter((action: any) =>
						action.presentation?.effectLabel === expectedSpellName
						&& action.presentation?.targetName === expectedTargetName)
					.map((action: any) => action.status);
			}, {expectedSpellName: spellName, expectedTargetName: targetName}),
			{timeout: 20_000},
		).toContain(status);
	}

	async cancelOutgoingPeerSpell ({spellName, targetName}: {spellName: string; targetName: string}): Promise<void> {
		const outgoing = this.page.locator("#charsheet-peer-targeting");
		const control = outgoing.getByRole("button", {name: `Cancel ${spellName} request for ${targetName}`}).last();
		await expect(control).toBeVisible({timeout: 20_000});
		await control.click();
		await this.expectOutgoingPeerSpellStatus({spellName, targetName, status: "cancelled"});
	}

	async expectLiveAwardArrival ({
		itemName,
		source,
		quantity,
		reason,
	}: {
		itemName: string;
		source: string;
		quantity: number;
		reason?: string;
	}): Promise<void> {
		const notice = `Received ${quantity > 1 ? `${quantity}× ` : ""}${itemName}${reason ? ` — ${reason}` : ""}.`;
		await expect(this.page.locator(".toast__wrp-content").filter({hasText: notice})).toBeVisible({timeout: 15_000});
		await expect.poll(() => this.page.evaluate(
			({itemNameNxt, sourceNxt}) => {
				const inventory = (window as any).charSheet?._state?._data?.inventory || [];
				return inventory
					.filter((entry: any) => entry.item?.name === itemNameNxt && entry.item?.source === sourceNxt)
					.reduce((total: number, entry: any) => total + Number(entry.quantity || 0), 0);
			},
			{itemNameNxt: itemName, sourceNxt: source},
		), {timeout: 15_000}).toBe(quantity);
	}

	async expectLiveXpAwardArrival ({
		amount,
		totalXp,
		reason,
	}: {
		amount: number;
		totalXp: number;
		reason?: string;
	}): Promise<void> {
		const notice = `Received ${amount} XP (${totalXp} XP total)${reason ? ` — ${reason}` : ""}.`;
		await expect(this.page.locator(".toast__wrp-content").filter({hasText: notice})).toBeVisible({timeout: 15_000});
		await expect.poll(
			() => this.page.evaluate(() => Number((window as any).charSheet?._state?._data?.xp || 0)),
			{timeout: 15_000},
		).toBe(totalXp);
	}

	async expectActivitySurvivesRefresh ({
		campaignId,
		expectedText,
	}: {
		campaignId: string;
		expectedText: string[];
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const activity = this.page.locator("#campaign-activity-list");
		for (const text of expectedText) await expect(activity).toContainText(text);
		await this.page.reload();
		await expect(this.page.locator("#campaign-content")).toBeVisible({timeout: 30_000});
		for (const text of expectedText) await expect(activity).toContainText(text);
	}

	async editCharacterHpAndRollInitiative ({
		campaignId,
		characterId,
		name,
		hp,
		rollVisibility = "all_members",
	}: {
		campaignId: string;
		characterId: string;
		name: string;
		hp: number;
		rollVisibility?: "all_members" | "actor_and_dm";
	}): Promise<void> {
		await this.openCharacterSheet({campaignId, characterId, name});
		await this.waitForCharacterRealtimeLive();
		await this.page.locator("#charsheet-ipt-hp-current").evaluate((input: HTMLInputElement, value) => {
			input.value = `${value}`;
			input.dispatchEvent(new Event("change", {bubbles: true}));
		}, hp);
		await expect.poll(async () => (await this.getCharacter(characterId)).data.hp.current, {timeout: 15_000}).toBe(hp);
		await this.page.locator("#charsheet-btn-rolllog").click();
		const visibility = this.page.locator("#charsheet-roll-history-visibility");
		await expect(visibility).toBeVisible();
		await visibility.selectOption(rollVisibility);
		await expect.poll(async () => (await this.getCharacter(characterId)).data.settings?.hubRollVisibility).toBe(rollVisibility);
		await this.page.locator(".charsheet__roll-history-btn", {hasText: "✕"}).click();
		await this.page.locator("#charsheet-box-initiative").click();
		await expect.poll(async () => (await this.getEvents(campaignId))
			.filter(event => event.type === "roll.logged" && event.aggregateId === characterId && event.visibility === rollVisibility)
			.length).toBeGreaterThan(0);
	}

	async switchCharacterAndExpectRollVisibility ({
		characterId,
		rollVisibility,
	}: {
		characterId: string;
		rollVisibility: "all_members" | "actor_and_dm";
	}): Promise<void> {
		const traceKey = "__hubE2eCharacterSwitchTrace";
		await this.page.evaluate(({targetCharacterId, key}) => {
			const sheet = (window as any).charSheet;
			if (!sheet?._pLoadCharacter) throw new Error("Character Sheet load handler is unavailable.");
			const originalLoad = sheet._pLoadCharacter;
			sheet[key] = {
				targetCharacterId,
				generationBefore: sheet._characterLoadGeneration,
				loadCalls: 0,
				loadResult: "not-started",
				loadError: null,
			};
			sheet._pLoadCharacter = async function (nextCharacterId: string) {
				if (nextCharacterId !== targetCharacterId) return originalLoad.call(this, nextCharacterId);
				const trace = this[key];
				trace.loadCalls++;
				trace.loadResult = "pending";
				try {
					const result = await originalLoad.call(this, nextCharacterId);
					trace.loadResult = result;
					return result;
				} catch (error) {
					trace.loadError = {
						name: error instanceof Error ? error.name : null,
						message: error instanceof Error ? error.message : `${error}`,
						code: (error as any)?.code ?? null,
					};
					throw error;
				} finally {
					this._pLoadCharacter = originalLoad;
				}
			};
		}, {targetCharacterId: characterId, key: traceKey});

		await this.page.locator("#charsheet-sel-character").selectOption(characterId);
		const getSwitchState = () => this.page.evaluate(({targetCharacterId, key}) => {
			const sheet = (window as any).charSheet;
			const trace = sheet?.[key] || {};
			const generationCurrent = sheet?._characterLoadGeneration ?? null;
			return {
				selectorValue: (document.querySelector("#charsheet-sel-character") as HTMLSelectElement | null)?.value ?? null,
				urlId: new URL(window.location.href).searchParams.get("id"),
				currentCharacterId: sheet?._currentCharacterId ?? null,
				loadCalls: trace.loadCalls ?? 0,
				loadResult: trace.loadResult ?? "missing",
				loadError: trace.loadError ?? null,
				generationBefore: trace.generationBefore ?? null,
				generationCurrent,
				generationDelta: Number.isInteger(trace.generationBefore) && Number.isInteger(generationCurrent)
					? generationCurrent - trace.generationBefore
					: null,
				targetCharacterId,
			};
		}, {targetCharacterId: characterId, key: traceKey});
		try {
			await expect.poll(async () => {
				const state = await getSwitchState();
				return {
					selectorValue: state.selectorValue,
					urlId: state.urlId,
					currentCharacterId: state.currentCharacterId,
					loadCalls: state.loadCalls,
					loadResult: state.loadResult,
					loadError: state.loadError,
					generationDelta: state.generationDelta,
				};
			}, {timeout: 5_000}).toEqual({
				selectorValue: characterId,
				urlId: characterId,
				currentCharacterId: characterId,
				loadCalls: 1,
				loadResult: true,
				loadError: null,
				generationDelta: 1,
			});
		} catch (error) {
			throw new Error(`Character switch did not converge: ${JSON.stringify(await getSwitchState())}`, {cause: error});
		}

		await this.page.locator("#charsheet-btn-rolllog").click();
		const visibility = this.page.locator("#charsheet-roll-history-visibility");
		await expect(visibility).toBeVisible();
		await expect(visibility).toHaveValue(rollVisibility);
		await this.page.locator(".charsheet__roll-history-btn", {hasText: "✕"}).click();
	}

	async rollInitiativeAndExpectVisibility ({
		campaignId,
		characterId,
		rollVisibility,
	}: {
		campaignId: string;
		characterId: string;
		rollVisibility: "all_members" | "actor_and_dm";
	}): Promise<void> {
		const countMatchingEvents = async () => (await this.getEvents(campaignId))
			.filter(event => event.type === "roll.logged" && event.aggregateId === characterId && event.visibility === rollVisibility)
			.length;
		const countBefore = await countMatchingEvents();
		await this.page.locator("#charsheet-box-initiative").click();
		await expect.poll(countMatchingEvents).toBe(countBefore + 1);
	}

	async editCharacterHpAndResolveDeviceConflict ({
		campaignId,
		characterId,
		name,
		hp,
		resolution,
	}: {
		campaignId: string;
		characterId: string;
		name: string;
		hp: number;
		resolution: "Use Local" | "Use Server";
	}): Promise<void> {
		if (!this.page.url().includes(`/charactersheet.html?id=${encodeURIComponent(characterId)}`)) {
			await this.openCharacterSheet({campaignId, characterId, name});
		}
		await this.waitForCharacterRealtimeLive();
		await this.page.locator("#charsheet-ipt-hp-current").fill(`${hp}`);
		await this.page.locator("#charsheet-ipt-hp-current").blur();
		await expect(this.page.getByText("Character Changed on Another Device", {exact: true})).toBeVisible();
		await this.page.getByRole("button", {name: new RegExp(resolution)}).click();
		await expect(this.page.getByText("Character Changed on Another Device", {exact: true})).toBeHidden();
	}

	async editCharacterHpWhileOffline ({
		campaignId,
		characterId,
		name,
		hp,
	}: {
		campaignId: string;
		characterId: string;
		name: string;
		hp: number;
	}): Promise<void> {
		if (!this.page.url().includes(`/charactersheet.html?id=${encodeURIComponent(characterId)}`)) {
			await this.openCharacterSheet({campaignId, characterId, name});
		}
		await this.waitForCharacterRealtimeLive();
		allowOfflineHubRequests("editCharacterHpWhileOffline edits the sheet while offline on purpose.");
		await this.page.context().setOffline(true);
		await this.page.locator("#charsheet-ipt-hp-current").fill(`${hp}`);
		await this.page.locator("#charsheet-ipt-hp-current").blur();
		await expect(this.page.locator("#charsheet-save-indicator")).toHaveClass(/charsheet__save-indicator--error/);
		await expect(this.page.locator("#charsheet-save-indicator .charsheet__save-icon")).toHaveText("✗");
		await expect(this.page.locator("#charsheet-ipt-hp-current")).toHaveValue(`${hp}`);
	}

	async reconnectAndResolveCharacterConflict ({
		hp,
		resolution,
	}: {
		hp: number;
		resolution: "Use Local" | "Use Server";
	}): Promise<void> {
		await this.page.context().setOffline(false);
		await expect(this.page.getByText("Character Changed on Another Device", {exact: true})).toBeVisible({timeout: 20_000});
		await this.page.getByRole("button", {name: new RegExp(resolution)}).click();
		await expect(this.page.getByText("Character Changed on Another Device", {exact: true})).toBeHidden();
		await expect(this.page.locator("#charsheet-ipt-hp-current")).toHaveValue(`${hp}`);
		await expect(this.page.locator("#charsheet-save-indicator")).not.toHaveClass(/charsheet__save-indicator--error/);
		await expect(this.page.locator("#charsheet-save-indicator .charsheet__save-icon")).toHaveText("✓");
	}

	async expectCampaignCharacterHp ({characterName, hp, maxHp = 12}: {characterName: string; hp: number; maxHp?: number}): Promise<void> {
		const row = this.page.locator("#campaign-party-roster .hub-data-row").filter({hasText: characterName});
		await expect(row).toContainText(`HP ${hp}/${maxHp}`, {timeout: 15_000});
	}

	async expectLiveCharacterUpdateAndRoll ({characterName, hp}: {characterName: string; hp: number}): Promise<void> {
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates connected");
		await this.expectCampaignCharacterHp({characterName, hp});
		const roll = this.page.locator("#campaign-activity-list .hub-activity-row")
			.filter({hasText: characterName})
			.filter({hasText: "Initiative"})
			.first();
		await expect(roll).toContainText(/Result: -?\d+/, {timeout: 15_000});
	}

	async signOutAndExpectLocalCharacter ({characterId, name}: {characterId: string; name: string}): Promise<void> {
		// Force the sign-out race deterministically, without latency: the page's startup account-sessions read
		// is held in flight across the Sign out click and released only once the BFF has answered the logout
		// (so the session is already revoked). The page's post-logout navigation is held until every released
		// read has settled, so a read the page failed to cancel cannot be torn down by that navigation either:
		// it reaches the revoked session as a 401, which Chrome logs and the strict console gate rejects. The
		// page passes only by cancelling those reads itself before it revokes the session.
		// The roster lists (/api/campaigns, /api/characters) are issued before the account reads and are
		// awaited by them, so holding those up front would stop the account reads from ever starting.
		// Instead, any roster list the page issues once the account read is held (a late refetch around
		// sign-out) is held and released the same way.
		const accountPattern = "**/api/account/sessions";
		const rosterPattern = /\/api\/(campaigns|characters)(\?[^/]*)?$/;
		const navigationPattern = "**/hub.html";
		const accountHold = createHoldSignal("The sign-out /api/account/sessions hold", 10_000);
		let releaseHeld = () => {};
		const heldGate = new Promise<void>(resolve => { releaseHeld = resolve; });
		let releaseNavigation = () => {};
		const navigationGate = new Promise<void>(resolve => { releaseNavigation = resolve; });
		const heldReads: Promise<void>[] = [];
		let isReleased = false;
		let isRosterHoldArmed = false;
		const pHoldRead = async (route: Route) => {
			heldReads.push(pWaitForRequestSettled(this.page, route.request()));
			await heldGate;
			// The page may already have cancelled the request; that is the expected outcome.
			await route.continue().catch(() => {});
		};
		const onAccountRoute = async (route: Route) => {
			if (!isReleased && route.request().resourceType() === "fetch") {
				isRosterHoldArmed = true;
				accountHold.markHeld();
				return pHoldRead(route);
			}
			await route.continue().catch(() => {});
		};
		const onRosterRoute = async (route: Route) => {
			if (isRosterHoldArmed && !isReleased && route.request().resourceType() === "fetch") return pHoldRead(route);
			await route.continue().catch(() => {});
		};
		const onNavigationRoute = async (route: Route) => {
			const request = route.request();
			if (request.isNavigationRequest() && request.frame() === this.page.mainFrame()) await navigationGate;
			await route.continue().catch(() => {});
		};
		await this.page.route(accountPattern, onAccountRoute);
		await this.page.route(rosterPattern, onRosterRoute);
		try {
			await this.gotoHub();
			await accountHold.pWaitUntilHeld();
			isRosterHoldArmed = true;
			// Registered after the Hub has loaded, so only the post-logout navigation is held.
			await this.page.route(navigationPattern, onNavigationRoute);
			const logoutResponse = this.page.waitForResponse(response => response.request().method() === "POST"
				&& new URL(response.url()).pathname === "/api/logout");
			await this.page.locator("#hub-logout").click();
			expect((await logoutResponse).ok()).toBe(true);
			isReleased = true;
			releaseHeld();
			let settleTimer: ReturnType<typeof setTimeout> | undefined;
			try {
				await Promise.race([
					Promise.all(heldReads),
					new Promise<never>((_resolve, reject) => {
						settleTimer = setTimeout(() => reject(new Error("A read held across sign-out never settled after its release.")), 15_000);
					}),
				]);
			} finally {
				clearTimeout(settleTimer);
			}
			releaseNavigation();
			await expect(this.page.locator("#hub-signed-out")).toBeVisible();
		} finally {
			isReleased = true;
			releaseHeld();
			releaseNavigation();
			await this.page.unroute(accountPattern, onAccountRoute);
			await this.page.unroute(rosterPattern, onRosterRoute);
			await this.page.unroute(navigationPattern, onNavigationRoute);
		}
		await this._gotoCharacterSheetAndWaitForName({
			path: `/charactersheet.html?id=${encodeURIComponent(characterId)}`,
			name,
		});
		await expect(this.page.locator(".charsheet__campaign-title")).toHaveText("Local character");
		await expect(this.page.locator(".charsheet__campaign-detail")).toHaveText("Saved only on this device");
	}

	private async _gotoCharacterSheetAndWaitForName ({path, name}: {path: string; name: string}): Promise<void> {
		await this.page.goto(path);
		await waitForToolsLoaded(this.page);
		await expect(this.page.locator("#charsheet-ipt-name")).toHaveValue(name);
	}

	async expectCampaignPartyTrackerProjection ({
		campaignId,
		name,
		campaignName = "Ashen March E2E",
	}: {
		campaignId: string;
		name: string;
		campaignName?: string;
	}): Promise<void> {
		// Uncaught page errors and console errors are enforced by the shared Hub console-error gate.
		const failedResponses: string[] = [];
		const onResponse = (response: import("@playwright/test").Response) => {
			if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
		};
		this.page.on("response", onResponse);
		try {
			await this.page.goto(`/dmscreen.html?hubCampaign=${encodeURIComponent(campaignId)}`);
			await expect.poll(
				() => this.page.evaluate(() => (window as any).DM_SCREEN?._hubCharacterProjections?.length || 0),
				{timeout: 30_000},
			).toBeGreaterThan(0);
			await expect(this.page.locator("#dm-screen-hub-status")).toContainText(campaignName);
			await expect(this.page.locator(".dm-hub__status-pill--live")).toContainText("Live party sync");
			await this.page.evaluate(async () => {
				const {PartyTrackerRoot} = await import("/js/dmscreen/partytracker/dmscreen-partytracker.js");
				const ee = (window as any).ee;
				const host = ee`<div id="hub-e2e-party-tracker"></div>`;
				Object.assign(host.style, {
					position: "fixed",
					inset: "0",
					zIndex: "10000",
					overflow: "auto",
					background: "white",
				});
				const hubStatus = (window as any).DM_SCREEN.getHubCampaignStatus();
				const root = new PartyTrackerRoot({
					fireBoardEvent () {},
					doSaveStateDebounced () {},
					getHubCampaignStatus: () => hubStatus,
				}, host);
				root.setStateFrom({
					characters: [{
						id: "manual-e2e",
						n: "Manual reference",
						ab: {str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10},
						cl: [{n: "Fighter", l: 1, s: "PHB"}],
					}],
				});
				root.render(host);
				root.setHubCharacterProjections((window as any).DM_SCREEN._hubCharacterProjections);
				for (const character of root._characters) {
					character._isExpanded = true;
					character._renderExpandedForm();
				}
				(window as any).HUB_E2E_PARTY_TRACKER = root;
				document.body.append(host);
			});
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__group--linked .dm-party__char-name")).toContainText(name);
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__linked-badge")).toHaveText("Campaign live");
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__group-title")).toHaveText([
				"Live campaign characters",
				"Manual workspace characters",
			]);
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__group--linked button[aria-label^='Remove']")).toHaveCount(0);
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__card--linked")).toContainText("Abilities");
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__card--linked")).toContainText("Movement and proficiencies");
			await expect(this.page.locator("#hub-e2e-party-tracker .dm-party__card--linked input, #hub-e2e-party-tracker .dm-party__card--linked select, #hub-e2e-party-tracker .dm-party__card--linked textarea")).toHaveCount(0);
			const manualName = this.page.locator("#hub-e2e-party-tracker .dm-party__group--manual input[aria-label='Character name']");
			await manualName.fill("Uncommitted manual draft");
			await this.page.evaluate(() => {
				(window as any).HUB_E2E_PARTY_TRACKER.setHubCharacterProjections((window as any).DM_SCREEN._hubCharacterProjections);
			});
			await expect(manualName).toHaveValue("Uncommitted manual draft");
			expect(failedResponses).toEqual([]);
		} finally {
			this.page.off("response", onResponse);
		}
	}

	async expectCampaignPartyTrackerHp (hp: number): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => {
				const projection = (window as any).DM_SCREEN?._hubCharacterProjections?.[0];
				const data = projection?.character?.data || projection?.data || projection;
				return data?.hp?.current;
			}),
			{timeout: 15_000},
		).toBe(hp);
		await this.page.evaluate(() => {
			(window as any).HUB_E2E_PARTY_TRACKER.setHubCharacterProjections((window as any).DM_SCREEN._hubCharacterProjections);
		});
		await expect(this.page.locator("#hub-e2e-party-tracker [aria-label^='Hit points']").first())
			.toHaveAttribute("aria-label", new RegExp(`^Hit points ${hp}/`));
	}

	async expectCampaignDmScreenDenied (campaignId: string): Promise<void> {
		await this.page.goto(`/dmscreen.html?hubCampaign=${encodeURIComponent(campaignId)}`);
		await expect(this.page.locator(".dm-hub__banner--permission_denied")).toContainText("Only the campaign DM or a co-DM");
		await expect(this.page.locator("#dm-screen-workspace")).toBeHidden();
		await expect.poll(() => this.page.evaluate(() => !!(window as any).DM_SCREEN)).toBe(false);
	}

	async grantXp ({
		campaignId,
		characterName,
		amount,
		reason,
		recipientExpectation,
	}: {
		campaignId: string;
		characterName: string;
		amount: number;
		reason?: string;
		recipientExpectation?: () => Promise<void>;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-xp-target").selectOption({label: characterName});
		await this.page.locator("#campaign-xp-amount").fill(`${amount}`);
		if (reason) await this.page.locator("#campaign-xp-reason").fill(reason);
		const recipientResult = recipientExpectation
			? recipientExpectation().then(() => null, error => error)
			: Promise.resolve(null);
		await this.page.locator("#campaign-xp-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-xp-form button[type='submit']")).toBeEnabled();
		const recipientError = await recipientResult;
		if (recipientError) throw recipientError;
	}

	private async selectItemAwardTargets (characterNames: string[]): Promise<void> {
		for (const checkbox of await this.page.locator("#campaign-item-targets input[type='checkbox']").all()) {
			await checkbox.uncheck();
		}
		for (const characterName of characterNames) {
			const target = this.page.locator("#campaign-item-targets .hub-item-award__target", {hasText: characterName});
			await expect(target).toHaveCount(1);
			await target.locator("input[type='checkbox']").check();
		}
	}

	async awardCatalogItems ({
		campaignId,
		characterNames,
		itemName,
		source,
		quantity,
		note,
		beforeUseSelection,
		afterUncertainResponse,
		recipientExpectation,
	}: {
		campaignId: string;
		characterNames: string[];
		itemName: string;
		source: string;
		quantity: number;
		note?: string;
		beforeUseSelection?: () => Promise<void>;
		afterUncertainResponse?: () => Promise<void>;
		recipientExpectation?: () => Promise<void>;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await expect(this.page.locator("#campaign-transfer-source option")).toHaveText(["Party inventory"]);
		const catalogTab = this.page.locator("#campaign-item-source-catalog");
		const stashTab = this.page.locator("#campaign-item-source-stash");
		await catalogTab.focus();
		await catalogTab.press("End");
		await expect(stashTab).toHaveAttribute("aria-selected", "true");
		await expect(stashTab).toBeFocused();
		await stashTab.press("Home");
		await expect(catalogTab).toHaveAttribute("aria-selected", "true");
		await expect(catalogTab).toBeFocused();
		const search = this.page.locator("#campaign-item-search");
		await search.fill(itemName);
		const itemResults = this.page.locator("#campaign-item-results");
		const matchingOptions = itemResults.locator("option").filter({hasText: `${itemName} — ${source}`});
		await expect(matchingOptions).toHaveCount(1);
		let selected = false;
		for (let attempt = 0; attempt < 3 && !selected; attempt++) {
			const matchingOption = matchingOptions.first();
			await expect(matchingOption).toBeAttached();
			const optionValue = await matchingOption.getAttribute("value");
			if (!optionValue) throw new Error(`No selectable award option was found for ${itemName} — ${source}.`);
			try {
				await itemResults.selectOption(optionValue, {timeout: 2_000});
				selected = true;
			} catch (error) {
				if (attempt === 2) throw error;
				await expect(itemResults.locator(`option[value="${optionValue.replaceAll("\"", "\\\"")}"]`)).toBeAttached();
			}
		}
		await beforeUseSelection?.();
		await this.page.locator("#campaign-item-use-selection").click();
		await expect(this.page.locator("#campaign-item-selection-summary")).toContainText(`${itemName} · ${source}`);
		await this.selectItemAwardTargets(characterNames);
		await this.page.locator("#campaign-item-quantity").fill(`${quantity}`);
		if (note) await this.page.locator("#campaign-item-note").fill(note);
		await expect(this.page.locator("#campaign-item-preview-summary"))
			.toHaveText(`${quantity} × ${itemName} for ${characterNames.length} recipient${characterNames.length === 1 ? "" : "s"}.`);
		await this.page.setViewportSize({width: 390, height: 844});
		await this._expectCurrentHubSurfaceAccessible();
		await this.page.setViewportSize({width: 1280, height: 720});

		const requestUrl = `**/api/campaigns/${campaignId}/item-awards`;
		const idempotencyKeys: string[] = [];
		const requestBodies: string[] = [];
		let attempt = 0;
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: getCampaignApiUrl(campaignId, "/item-awards"),
			reason: "awardCatalogItems commits the first award, then replaces its response with a synthetic 503 to prove recovery without resubmission.",
		}));
		await this.page.route(requestUrl, async route => {
			idempotencyKeys.push(route.request().headers()["idempotency-key"]);
			requestBodies.push(JSON.stringify(route.request().postDataJSON()));
			if (++attempt !== 1) throw new Error(`Expired item-award recovery resubmitted the command (attempts=${attempt}).`);
			const committed = await route.fetch();
			expect(committed.ok()).toBe(true);
			await route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({error: "HUB_UNAVAILABLE"}),
			});
		});
		const form = this.page.locator("#campaign-item-form");
		const submit = form.locator("button[type='submit']");
		const status = this.page.locator("#campaign-item-form-status");
		let recipientResult = Promise.resolve<unknown>(null);
		try {
			recipientResult = recipientExpectation
				? recipientExpectation().then(() => null, error => error)
				: Promise.resolve(null);
			await submit.click();
			await expect(status).toContainText("could not be confirmed");
			await expect(submit).toBeEnabled();
			await expect(submit).toHaveText("Retry previous award");
			await expect(search).toBeDisabled();
			await expect(this.page.locator("#campaign-item-note")).toBeDisabled();
			await expect(this.page.locator("#campaign-item-quantity")).toBeDisabled();
			await expect(this.page.locator("#campaign-item-targets input[type='checkbox']").first()).toBeDisabled();
			await afterUncertainResponse?.();
			await this.page.evaluate(() => {
				const storageKey = Object.keys(sessionStorage).find(key => key.startsWith("hub-item-award-draft:"));
				if (!storageKey) throw new Error("The item-award recovery draft was not persisted.");
				const draft = JSON.parse(sessionStorage.getItem(storageKey) || "null");
				draft.replayUntil = 1;
				sessionStorage.setItem(storageKey, JSON.stringify(draft));
			});
			await this.page.reload({waitUntil: "domcontentloaded"});
			await this.openCampaignWorkbench();
			await expect(status).toContainText("previous award outcome is unknown");
			await expect(submit).toBeEnabled();
			await expect(submit).toHaveText("Retry previous award");
			await expect(search).toBeDisabled();

			await submit.click();
			await expect(status)
				.toHaveText("The previously submitted award was already committed. Latest inventories are loaded.", {timeout: 15_000});
			expect(idempotencyKeys).toHaveLength(1);
			expect(new Set(requestBodies)).toEqual(new Set([requestBodies[0]]));
			await expect.poll(() => form.evaluate(element => ({
				ariaBusy: element.getAttribute("aria-busy"),
				hasMutationControlStates: !!(element as any)._hubMutationControlStates,
				hasProjectionControlStates: !!(element as any)._hubProjectionControlStates,
				isSearchDisabled: (element.querySelector("#campaign-item-search") as HTMLInputElement).disabled,
				isSubmitting: !!(element as any)._hubIsSubmitting,
			}))).toEqual({
				ariaBusy: null,
				hasMutationControlStates: false,
				hasProjectionControlStates: false,
				isSearchDisabled: false,
				isSubmitting: false,
			});
			await expect(search).toBeFocused();
			await expect(this.page.locator("#hub-error")).toBeHidden();
		} finally {
			await this.page.unroute(requestUrl);
		}
		const recipientError = await recipientResult;
		if (recipientError) throw recipientError;
	}

	async awardStashItems ({
		campaignId,
		characterNames,
		itemName,
		source,
		quantity,
	}: {
		campaignId: string;
		characterNames: string[];
		itemName: string;
		source: string;
		quantity: number;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-item-source-stash").click();
		const itemResults = this.page.locator("#campaign-item-results");
		const matchingOption = itemResults.locator("option").filter({hasText: `${itemName} — ${source}`}).first();
		await expect(matchingOption).toBeAttached();
		const optionValue = await matchingOption.getAttribute("value");
		if (!optionValue) throw new Error(`No selectable stash award option was found for ${itemName} — ${source}.`);
		await itemResults.selectOption(optionValue, {timeout: 15_000});
		await this.page.locator("#campaign-item-use-selection").click();
		await this.selectItemAwardTargets(characterNames);
		await this.page.locator("#campaign-item-quantity").fill(`${quantity}`);
		await this.submitProjectionFormWhenReady("campaign-item-form");
		await expect(this.page.locator("#campaign-item-form-status"))
			.toHaveText(
				`${quantity} × ${itemName} awarded to ${characterNames.length} character${characterNames.length === 1 ? "" : "s"}.`,
				{timeout: 15_000},
			);
	}

	async applyDamage ({campaignId, characterName, amount}: {campaignId: string; characterName: string; amount: number}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: characterName});
		await this.page.locator("#campaign-action-type").selectOption("damage");
		await this.page.locator("#campaign-action-value").fill(`${amount}`);
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-action-form-status")).toContainText("Effect applied.");
	}

	async applyCondition ({
		campaignId,
		characterName,
		conditionName,
		source,
	}: {
		campaignId: string;
		characterName: string;
		conditionName: string;
		source: string;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: characterName});
		await this.page.locator("#campaign-action-type").selectOption("condition_add");
		await this.page.locator("#campaign-action-condition").selectOption({label: `${conditionName} (${source})`});
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-action-form-status")).toContainText("Effect applied.");
	}

	async removeCondition ({
		campaignId,
		characterName,
		conditionName,
		source,
	}: {
		campaignId: string;
		characterName: string;
		conditionName: string;
		source: string;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: characterName});
		await this.page.locator("#campaign-action-type").selectOption("condition_remove");
		await this.page.locator("#campaign-action-condition").selectOption({label: `${conditionName} (${source})`});
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-action-form-status")).toContainText("Effect applied.");
	}

	async spendSpellSlot ({campaignId, characterName, level, amount}: {campaignId: string; characterName: string; level: number; amount: number}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: characterName});
		await this.page.locator("#campaign-action-type").selectOption("spell_slot_spend");
		await this.page.locator("#campaign-action-slot-level").selectOption(`${level}`);
		await this.page.locator("#campaign-action-slot-amount").fill(`${amount}`);
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-action-form-status")).toContainText("Effect applied.");
	}

	async expectProtocolUpgradeRecovery ({campaignId, characterName}: {campaignId: string; characterName: string}): Promise<void> {
		const browser = this.page.context().browser();
		if (!browser) throw new Error("A browser-backed page is required.");
		const context = await browser.newContext({
			baseURL: new URL(this.page.url()).origin,
			ignoreHTTPSErrors: true,
			serviceWorkers: "block",
			storageState: await this.page.context().storageState(),
		});
		try {
			const page = await context.newPage();
			const helper = new HubCampaignPage(page);
			await helper.gotoCampaign(campaignId);
			await helper.openCampaignWorkbench();
			const apiUrl = "**/api/**";
			let intercepted = false;
			allowHubConsoleErrors(hubResourceFailure({
				status: 426,
				url: getCampaignApiUrl(campaignId, "/actions"),
				reason: "expectProtocolUpgradeRecovery answers the action proposal with a synthetic 426 PROTOCOL_UPDATE_REQUIRED.",
			}));
			await page.route(apiUrl, async route => {
				const request = route.request();
				if (request.method() !== "POST" || !request.url().endsWith(`/api/campaigns/${campaignId}/actions`)) return route.continue();
				intercepted = true;
				return route.fulfill({
					status: 426,
					contentType: "application/json",
					body: JSON.stringify({error: "PROTOCOL_UPDATE_REQUIRED", protocolVersion: "1"}),
				});
			});
			await page.locator("#campaign-action-target").selectOption({label: characterName});
			await page.locator("#campaign-action-type").selectOption("damage");
			await page.locator("#campaign-action-value").fill("1");
			await page.locator("#campaign-action-form button[type='submit']").click();
			await expect.poll(() => intercepted).toBe(true);
			await expect(page.locator("#campaign-connection-status")).toHaveText("Update required · data is read only");
			await expect(page.locator("#hub-error")).toContainText("page is out of date");
			const reload = page.getByRole("button", {name: "Reload now"});
			await expect(reload).toBeVisible();
			await page.unroute(apiUrl);
			await reload.click();
			await expect(page.locator("#campaign-connection-status")).toHaveText(/(?:Campaign data|Live updates) connected/);
		} finally {
			await context.close();
		}
	}

	async awardCatalogItemToPartyStash ({
		campaignId,
		itemName,
		source,
		quantity,
		recoverLostResponse = false,
		expectedTotalQuantity = quantity,
	}: {
		campaignId: string;
		itemName: string;
		source: string;
		quantity: number;
		recoverLostResponse?: boolean;
		expectedTotalQuantity?: number;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		const form = this.page.locator("#campaign-item-form");
		const search = this.page.locator("#campaign-item-search");
		const itemResults = this.page.locator("#campaign-item-results");
		const partyStashTarget = this.page.locator("input[name='itemAwardTarget'][value='party_inventory']");
		// The first realtime cursor after connecting queues a live refresh that conceals (disables) every control
		// of this form until it lands. Playwright's enabled check and its click are separate steps, so a refresh
		// starting between them makes the click land on a disabled control, which the browser ignores ("Clicking
		// the checkbox did not change its state"). Concealment keeps the draft, so composing is idempotent:
		// redo it from a settled form until the whole draft is observed.
		await expect(async () => {
			await expect(form).not.toHaveAttribute("data-hub-projection-refreshing", {timeout: 15_000});
			await this.page.locator("#campaign-item-source-catalog").click({timeout: 5_000});
			await search.fill(itemName, {timeout: 5_000});
			const option = itemResults.locator("option").filter({hasText: `${itemName} — ${source}`}).first();
			await expect(option).toBeAttached({timeout: 15_000});
			await itemResults.selectOption(await option.getAttribute("value") || "", {timeout: 5_000});
			await this.page.locator("#campaign-item-use-selection").click({timeout: 5_000});
			await expect(partyStashTarget).toBeVisible({timeout: 5_000});
			await partyStashTarget.check({timeout: 5_000});
			await this.page.locator("#campaign-item-quantity").fill(`${quantity}`, {timeout: 5_000});
			await expect(this.page.locator("#campaign-item-selection-summary"))
				.toHaveText(`Selected: ${itemName} · ${source}`, {timeout: 1_000});
			await expect(partyStashTarget).toBeChecked({timeout: 1_000});
			await expect(this.page.locator("#campaign-item-preview-summary"))
				.toHaveText(`${quantity} × ${itemName} to the party stash.`, {timeout: 1_000});
		}).toPass({timeout: 45_000});

		const requestBodies: any[] = [];
		const idempotencyKeys: string[] = [];
		const requestUrl = `**/api/campaigns/${campaignId}/item-awards`;
		const routeHandler = async (route: Route) => {
			idempotencyKeys.push(route.request().headers()["idempotency-key"]);
			requestBodies.push(route.request().postDataJSON());
			if (!recoverLostResponse) return route.continue();
			await route.fetch();
			await route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({error: "HUB_UNAVAILABLE"}),
			});
		};
		await this.page.route(requestUrl, routeHandler);
		try {
			await this.submitProjectionFormWhenReady("campaign-item-form");
			if (!recoverLostResponse) {
				await expect(this.page.locator("#campaign-item-form-status"))
					.toHaveText(`${quantity} × ${itemName} awarded to the party stash.`, {timeout: 15_000});
			} else {
				await expect(this.page.locator("#campaign-item-form-status")).toContainText("could not be confirmed");
				await expect(this.page.locator("#campaign-item-form button[type='submit']")).toHaveText("Retry previous award");
				await expect(this.page.locator("input[name='itemAwardTarget'][value='party_inventory']")).toBeChecked();
				await expect(this.page.locator("#campaign-item-selection-summary")).toHaveText(`Selected: ${itemName} · ${source}`);
				await expect(this.page.locator("#campaign-item-quantity")).toHaveValue(`${quantity}`);
				await expect(this.page.locator("#campaign-item-quantity")).toBeDisabled();

				await this.page.reload({waitUntil: "domcontentloaded"});
				await this.openCampaignWorkbench();
				await expect(this.page.locator("#campaign-item-form-status")).toContainText("previous award outcome is unknown");
				await expect(this.page.locator("input[name='itemAwardTarget'][value='party_inventory']")).toBeChecked();
				await expect(this.page.locator("#campaign-item-selection-summary")).toHaveText(`Selected: ${itemName} · ${source}`);
				await expect(this.page.locator("#campaign-item-quantity")).toHaveValue(`${quantity}`);

				await this.page.evaluate(() => {
					const storageKey = Object.keys(sessionStorage).find(key => key.startsWith("hub-item-award-draft:"));
					if (!storageKey) throw new Error("The item-award recovery draft was not persisted.");
					const draft = JSON.parse(sessionStorage.getItem(storageKey) || "null");
					draft.replayUntil = 1;
					sessionStorage.setItem(storageKey, JSON.stringify(draft));
				});
				await this.page.reload({waitUntil: "domcontentloaded"});
				await this.openCampaignWorkbench();
				await expect(this.page.locator("#campaign-item-form button[type='submit']")).toHaveText("Retry previous award");
				await this.submitProjectionFormWhenReady("campaign-item-form");
				await expect(this.page.locator("#campaign-item-form-status"))
					.toHaveText("The previously submitted award was already committed. Latest inventories are loaded.", {timeout: 15_000});
				expect(idempotencyKeys).toHaveLength(1);
				expect(requestBodies).toHaveLength(1);
			}
		} finally {
			await this.page.unroute(requestUrl, routeHandler);
		}
		expect(requestBodies).toHaveLength(1);
		expect(idempotencyKeys).toHaveLength(1);
		expect(requestBodies[0]).toEqual(expect.objectContaining({
			source: {
				kind: "catalog",
				item: expect.objectContaining({name: itemName, source}),
			},
			target: {kind: "party_inventory"},
			quantity,
		}));
		const inventory = await this.getPartyInventory(campaignId);
		const awardedEntry = inventory.inventory.find((entry: any) => entry.item?.name === itemName && entry.item?.source === source);
		const expectedItem = {...requestBodies[0].source.item};
		if (expectedItem.typeCode) {
			expectedItem.type = expectedItem.typeCode;
			delete expectedItem.typeCode;
		}
		expect(awardedEntry).toEqual(expect.objectContaining({
			quantity: expectedTotalQuantity,
			item: expect.objectContaining(expectedItem),
		}));
		expect(requestBodies).toEqual([expect.objectContaining({
			source: {
				kind: "catalog",
				item: expect.objectContaining({name: itemName, source}),
			},
			target: {kind: "party_inventory"},
			quantity,
		})]);
	}

	async expectInsufficientSpellSlotSpend ({campaignId, characterName, level, amount}: {campaignId: string; characterName: string; level: number; amount: number}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-action-target").selectOption({label: characterName});
		await this.page.locator("#campaign-action-type").selectOption("spell_slot_spend");
		await this.page.locator("#campaign-action-slot-level").selectOption(`${level}`);
		await this.page.locator("#campaign-action-slot-amount").fill(`${amount}`);
		allowHubConsoleErrors(hubResourceFailure({
			status: 409,
			url: getCampaignApiUrl(campaignId, "/actions"),
			reason: "expectInsufficientSpellSlotSpend spends more slots than the character has, so the BFF refuses the action with 409.",
		}));
		await this.page.locator("#campaign-action-form button[type='submit']").click();
		await expect(this.page.locator("#hub-error")).toContainText("no longer has enough of that resource");
	}

	async expectInsufficientTransferFeedback ({campaignId, characterName}: {campaignId: string; characterName: string}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: characterName});
		await this.page.locator("#campaign-transfer-target").selectOption({label: "Party inventory"});
		await this.page.locator("#campaign-transfer-gp").fill("999");
		await this.page.locator("#campaign-transfer-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-transfer-form-status")).toHaveText(/Only \d+ GP is available\./);
	}

	async expectSessionRevokedWhileOpen ({characterName}: {characterName: string}): Promise<void> {
		await expect(this.page.locator("#hub-error")).toContainText("session has expired");
		await expect(this.page.locator("#campaign-content")).toBeVisible();
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Signed out · data is read only");
		await expect(this.page.locator("#campaign-content")).toContainText(characterName);
		const mutationControls = this.page.locator(
			"#campaign-content button:not(#hub-logout), "
			+ "#campaign-content input, "
			+ "#campaign-content select, "
			+ "#campaign-content textarea",
		);
		await expect.poll(
			() => mutationControls.evaluateAll(controls => controls.every(control => (control as HTMLButtonElement).disabled)),
		).toBe(true);
		await expect(this.page.locator("#hub-logout")).toBeEnabled();
		await expect(this.page.getByRole("group", {name: "Sign-in providers"})).toBeVisible();
		const signIn = this.page.getByRole("link", {name: "Sign in with GitHub"});
		await expect(signIn).toBeVisible();
		await expect(signIn).toBeEnabled();
		const currentUrl = new URL(this.page.url());
		const signInUrl = new URL(await signIn.getAttribute("href") || "", currentUrl);
		expect(signInUrl.pathname).toBe("/auth/github/start");
		expect(signInUrl.searchParams.get("returnTo"))
			.toBe(`${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`);
	}

	async expectMembershipRevokedWhileOpen ({characterName}: {characterName: string}): Promise<void> {
		await expect(this.page.locator("#hub-error")).toContainText("no longer have access");
		await expect(this.page.locator("#campaign-content")).toBeHidden();
		await expect(this.page.locator("#campaign-content")).toBeEmpty();
		await expect(this.page.locator("body")).not.toContainText(characterName);
	}

	/**
	 * A live refresh conceals the campaign forms while it reloads campaign data: every control is disabled and the
	 * form is marked `data-hub-projection-refreshing`. Playwright's enabled check and its click are separate steps,
	 * so a refresh that begins between them makes the click land on a disabled button, which the browser ignores.
	 * Submit only once the form is ready, then confirm the form's submit event actually fired while it was not
	 * concealed; only a click that provably submitted nothing is repeated, so a command is never sent twice.
	 */
	private async submitProjectionFormWhenReady (formId: string): Promise<void> {
		type ObservedForm = HTMLFormElement & {_e2eIsSubmitAccepted?: boolean | null};
		const form = this.page.locator(`#${formId}`);
		const submit = form.locator("button[type='submit']");
		for (let attempt = 1; ; attempt++) {
			await expect(form).not.toHaveAttribute("data-hub-projection-refreshing", {timeout: 15_000});
			await expect(submit).toBeEnabled({timeout: 15_000});
			await form.evaluate((element: ObservedForm) => {
				element._e2eIsSubmitAccepted = null;
				element.addEventListener("submit", () => {
					element._e2eIsSubmitAccepted = !element.hasAttribute("data-hub-projection-refreshing");
				}, {once: true});
			});
			await submit.click();
			if (await form.evaluate((element: ObservedForm) => element._e2eIsSubmitAccepted)) return;
			expect(attempt, `#${formId} never submitted; a projection refresh kept swallowing the click.`).toBeLessThan(3);
		}
	}

	async reserveItemAndCurrencyToParty ({
		campaignId,
		characterName,
		itemName,
		quantity,
		currency,
		isPostConnectRefreshHeld = false,
	}: {
		campaignId: string;
		characterName: string;
		itemName: string;
		quantity: number;
		currency: Partial<Record<"cp" | "sp" | "ep" | "gp" | "pp", number>>;
		/**
		 * Reproduce the drill race deterministically: hold the first realtime baseline until the form is filled,
		 * then hold the post-connect live refresh's transfer read and click submit while that refresh conceals the
		 * form. The click must be explained rather than silently dropped, and the draft must submit once it lands.
		 */
		isPostConnectRefreshHeld?: boolean;
	}): Promise<void> {
		const realtimeHold: {fnRelease: (() => void) | null} = {fnRelease: null};
		if (isPostConnectRefreshHeld) {
			let isConnectionHeld = true;
			await this.page.routeWebSocket(/\/ws\/campaign\//, ws => {
				const server = ws.connectToServer();
				if (!isConnectionHeld) return;
				isConnectionHeld = false;
				let heldMessages: Array<string | Buffer> | null = [];
				server.onMessage(message => {
					if (heldMessages) heldMessages.push(message);
					else ws.send(message);
				});
				realtimeHold.fnRelease = () => {
					const messages = heldMessages || [];
					heldMessages = null;
					for (const message of messages) ws.send(message);
				};
			});
		}
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: characterName});
		expect(await this.page.locator("#campaign-transfer-target").inputValue())
			.not.toBe(await this.page.locator("#campaign-transfer-source").inputValue());
		await this.page.locator("#campaign-transfer-target").selectOption({label: "Party inventory"});
		const itemOption = this.page.locator("#campaign-transfer-entry option", {hasText: itemName}).first();
		await expect(itemOption).toContainText("available");
		await this.page.locator("#campaign-transfer-entry").selectOption(await itemOption.getAttribute("value") || "");
		await this.page.locator("#campaign-transfer-quantity").fill(`${quantity}`);
		for (const [type, amount] of Object.entries(currency)) {
			await this.page.locator(`#campaign-transfer-${type}`).fill(`${amount}`);
		}
		if (isPostConnectRefreshHeld) await this.expectSubmitExplainedWhilePostConnectRefreshHeld({campaignId, realtimeHold, currency});
		await this.submitProjectionFormWhenReady("campaign-transfer-form");
		await expect(this.page.locator("#campaign-transfer-form-status")).toContainText("Transfer reserved.");
	}

	private async expectSubmitExplainedWhilePostConnectRefreshHeld ({
		campaignId,
		realtimeHold,
		currency,
	}: {
		campaignId: string;
		realtimeHold: {fnRelease: (() => void) | null};
		currency: Partial<Record<"cp" | "sp" | "ep" | "gp" | "pp", number>>;
	}): Promise<void> {
		await expect.poll(() => !!realtimeHold.fnRelease, {
			message: "The campaign realtime connection was never routed through the hold.",
			timeout: 15_000,
		}).toBe(true);
		const form = this.page.locator("#campaign-transfer-form");
		const submit = form.locator("button[type='submit']");
		const status = this.page.locator("#campaign-transfer-form-status");
		const transfersPath = `/api/campaigns/${campaignId}/transfers`;
		const heldReads: Route[] = [];
		let isHoldingReads = true;
		let proposalCount = 0;
		const holdTransferRead = (route: Route) => {
			if (!isHoldingReads || route.request().method() !== "GET") return route.fallback();
			heldReads.push(route);
		};
		const observeProposal = (request: Request) => {
			if (request.method() === "POST" && new URL(request.url()).pathname === transfersPath) proposalCount++;
		};
		this.page.on("request", observeProposal);
		await this.page.route(`**${transfersPath}`, holdTransferRead);
		try {
			// The first cursor after connecting queues a live refresh; it conceals the form once the party stash
			// lands and then reads pending transfers, which is held here.
			realtimeHold.fnRelease!();
			await expect.poll(() => heldReads.length, {
				message: "The post-connect live refresh never reached its pending-transfer read.",
				timeout: 15_000,
			}).toBeGreaterThan(0);
			await expect(submit).toBeDisabled();
			// The drill click landed on this concealed button. A browser ignores clicks on a disabled button, so the
			// product must say why nothing happened instead of leaving an empty status.
			await submit.click({force: true});
			await expect(status, "A submit during the post-connect refresh was dropped with no explanation.")
				.toHaveText(/Refreshing campaign data/);
			await expect(form).toHaveAttribute("data-hub-projection-refreshing", "true");
			await expect(submit).toHaveAttribute("title", /refreshing/i);
			expect(proposalCount, "The concealed draft must not be sent while the refresh is held.").toBe(0);
		} finally {
			isHoldingReads = false;
			await Promise.all(heldReads.map(route => route.continue()));
			await this.page.unroute(`**${transfersPath}`, holdTransferRead);
			this.page.off("request", observeProposal);
		}
		await expect(form).not.toHaveAttribute("data-hub-projection-refreshing");
		await expect(status).toHaveText("");
		for (const [type, amount] of Object.entries(currency)) {
			await expect(this.page.locator(`#campaign-transfer-${type}`)).toHaveValue(`${amount}`);
		}
	}

	async submitAuthoritativeItemTransfer ({
		campaignId,
		sourceName,
		targetName,
		itemName,
		quantity,
	}: {
		campaignId: string;
		sourceName: string;
		targetName: string;
		itemName: string;
		quantity: number;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: sourceName});
		await this.page.locator("#campaign-transfer-target").selectOption({label: targetName});
		const itemOption = this.page.locator("#campaign-transfer-entry option", {hasText: itemName}).first();
		const itemValue = await itemOption.getAttribute("value") || "";
		await this.page.locator("#campaign-transfer-entry").selectOption(itemValue);
		await this.page.locator("#campaign-transfer-quantity").fill(`${quantity}`);
		await expect(this.page.locator("#campaign-transfer-entry")).toHaveValue(itemValue);
		const proposalPath = `/api/campaigns/${campaignId}/transfers`;
		const resolutionPathPrefix = `${proposalPath}/`;
		const proposalMatcher = `**${proposalPath}`;
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: getCampaignApiUrl(campaignId, "/transfers"),
			reason: "submitAuthoritativeItemTransfer commits the first proposal, then replaces its response with a synthetic 503 to prove an exact retry.",
		}));
		const proposalBodies: string[] = [];
		const proposalKeys: Array<string | undefined> = [];
		let proposalAttempts = 0;
		let retryTransferStatus: string | null = null;
		let resolutionCount = 0;
		const observeResolution = (request: Request) => {
			const pathname = new URL(request.url()).pathname;
			if (request.method() === "POST" && pathname.startsWith(resolutionPathPrefix) && pathname.endsWith("/resolve")) {
				resolutionCount++;
			}
		};
		const loseFirstProposalResponse = async (route: Route) => {
			const body = route.request().postData();
			if (!body) {
				await route.continue();
				return;
			}
			proposalAttempts++;
			proposalBodies.push(body);
			proposalKeys.push(route.request().headers()["idempotency-key"]);
			if (proposalAttempts === 1) {
				const committed = await route.fetch();
				expect(committed.ok()).toBe(true);
				expect((await committed.json()).transfer?.status).toBe("committed");
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({error: "NETWORK_UNAVAILABLE"}),
				});
				return;
			}
			const retried = await route.fetch();
			expect(retried.ok()).toBe(true);
			retryTransferStatus = (await retried.json()).transfer?.status || null;
			await route.fulfill({response: retried});
		};
		this.page.on("request", observeResolution);
		await this.page.route(proposalMatcher, loseFirstProposalResponse);
		try {
			await this.page.locator("#campaign-transfer-form button[type='submit']").click();
			await expect(this.page.locator("#campaign-transfer-form-status")).toContainText("outcome is not yet confirmed");
			const retry = this.page.locator("#campaign-transfer-form button[type='submit']");
			await expect(retry).toHaveText("Retry transfer");
			await expect(this.page.locator("#campaign-transfer-source")).toBeDisabled();
			await expect(this.page.locator("#campaign-transfer-target")).toBeDisabled();
			await expect(this.page.locator("#campaign-transfer-entry")).toBeDisabled();
			await expect(this.page.locator("#campaign-transfer-entry")).toHaveValue(itemValue);
			await expect(this.page.locator("#campaign-transfer-quantity")).toBeDisabled();
			await expect(this.page.locator("#campaign-transfer-quantity")).toHaveValue(`${quantity}`);
			const isRetryProposalObserved = () => {
				if (proposalAttempts > 2) {
					throw new Error(`Transfer retry issued duplicate proposals (proposals=${proposalAttempts}).`);
				}
				return proposalAttempts === 2;
			};
			const pWaitForRetryProposalOrReplacement = async () => {
				await expect.poll(
					async () => isRetryProposalObserved() || await retry.isEnabled().catch(() => false),
					{timeout: 5_000},
				).toBe(true);
				return isRetryProposalObserved();
			};
			for (let attempt = 1; attempt <= 2; attempt++) {
				if (attempt === 2 && isRetryProposalObserved()) break;
				if (await pWaitForRetryProposalOrReplacement()) break;
				if (attempt === 2 && isRetryProposalObserved()) break;
				try {
					await retry.click({timeout: 5_000});
				} catch (error) {
					if (isRetryProposalObserved()) break;
					if (attempt === 1 && await pWaitForRetryProposalOrReplacement()) break;
					const isEnabled = await retry.isEnabled().catch(() => false);
					if (attempt === 1 && isEnabled) continue;
					throw new Error(
						`Transfer retry click did not issue a second proposal `
						+ `(attempt=${attempt}, proposals=${proposalAttempts}, enabled=${isEnabled}).`,
						{cause: error},
					);
				}
				try {
					await expect.poll(isRetryProposalObserved, {timeout: 5_000}).toBe(true);
					break;
				} catch (error) {
					if (isRetryProposalObserved()) break;
					if (attempt === 1 && await pWaitForRetryProposalOrReplacement()) break;
					const isEnabled = await retry.isEnabled().catch(() => false);
					if (attempt === 1 && isEnabled) continue;
					throw new Error(
						`Transfer retry did not issue a second proposal `
						+ `(attempt=${attempt}, proposals=${proposalAttempts}, enabled=${isEnabled}).`,
						{cause: error},
					);
				}
			}
			await expect.poll(isRetryProposalObserved, {timeout: 15_000}).toBe(true);
			await expect.poll(() => retryTransferStatus, {timeout: 15_000}).toBe("committed");
			await expect(this.page.locator("#campaign-transfer-form")).not.toHaveAttribute("aria-busy", "true", {timeout: 15_000});
			await expect(this.page.locator("#campaign-pending-transfers .hub-data-row")).toHaveCount(0);
			expect(proposalAttempts).toBe(2);
			expect(new Set(proposalBodies)).toEqual(new Set([proposalBodies[0]]));
			expect(new Set(proposalKeys)).toEqual(new Set([proposalKeys[0]]));
			expect(resolutionCount).toBe(0);
		} finally {
			await this.page.unroute(proposalMatcher, loseFirstProposalResponse);
			this.page.off("request", observeResolution);
		}
	}

	async reserveRepeatedItemTransfersAfterRefreshRetry ({
		campaignId,
		sourceName,
		targetName,
		itemName,
		quantity,
	}: {
		campaignId: string;
		sourceName: string;
		targetName: string;
		itemName: string;
		quantity: number;
	}): Promise<void> {
		// A live refresh already in flight at submit could absorb the commit before its own
		// invalidation fences the form, so submit only once campaign reads have been idle for longer
		// than the live-refresh debounce.
		const campaignReadPrefix = `/api/campaigns/${campaignId}/`;
		const inFlightCampaignReads = new Set<Request>();
		let lastCampaignReadAt = Date.now();
		const isCampaignRead = (request: Request) => request.method() === "GET" && new URL(request.url()).pathname.startsWith(campaignReadPrefix);
		const onCampaignReadStarted = (request: Request) => {
			if (!isCampaignRead(request)) return;
			inFlightCampaignReads.add(request);
			lastCampaignReadAt = Date.now();
		};
		const onCampaignReadSettled = (request: Request) => {
			if (!inFlightCampaignReads.delete(request)) return;
			lastCampaignReadAt = Date.now();
		};
		const stopTrackingCampaignReads = () => {
			this.page.off("request", onCampaignReadStarted);
			this.page.off("requestfinished", onCampaignReadSettled);
			this.page.off("requestfailed", onCampaignReadSettled);
		};
		this.page.on("request", onCampaignReadStarted);
		this.page.on("requestfinished", onCampaignReadSettled);
		this.page.on("requestfailed", onCampaignReadSettled);
		const pWaitForCampaignReadsQuiescent = async () => {
			await expect.poll(
				() => inFlightCampaignReads.size === 0 && Date.now() - lastCampaignReadAt >= 600,
				{timeout: 15_000, intervals: [100]},
			).toBe(true);
			stopTrackingCampaignReads();
		};
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: sourceName});
		await this.page.locator("#campaign-transfer-target").selectOption({label: targetName});
		const itemOption = this.page.locator("#campaign-transfer-entry option", {hasText: itemName}).first();
		await this.page.locator("#campaign-transfer-entry").selectOption(await itemOption.getAttribute("value") || "");
		await this.page.locator("#campaign-transfer-quantity").fill(`${quantity}`);

		const transferMatcher = `**/api/campaigns/${campaignId}/transfers`;
		const partyMatcher = `**/api/campaigns/${campaignId}/party-inventory`;
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: getCampaignApiUrl(campaignId, "/party-inventory"),
			reason: "This transfer-recovery helper fails party-stash refreshes with a synthetic 503 on purpose.",
		}));
		let transferPostCount = 0;
		let failedRefreshCount = 0;
		let shouldFailRefresh = true;
		let isRealtimeRefreshFirst = false;
		let realtimeRefreshHoldError: unknown = null;
		const activeTransferRoutes = new Set<Promise<void>>();
		const failRefresh = (route: Route) => {
			if (!shouldFailRefresh) return route.continue();
			failedRefreshCount++;
			return route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}}),
			});
		};
		// The committed transfer's own realtime invalidation fences the form and starts a live
		// refresh that can finish before the POST reply arrives (seen at ~35ms RTT). Hold the reply
		// until that fence has landed and a post-fence live refresh has failed, so the success always
		// arrives behind the fence and recovery cannot depend on which refresh wins.
		const pHoldReplyUntilRealtimeRefreshFails = async () => {
			try {
				await this.page.waitForFunction(
					() => (document.getElementById("campaign-transfer-source") as HTMLSelectElement | null)?.options.length === 0,
					undefined,
					{polling: "raf", timeout: 15_000},
				);
				const failedRefreshCountAtFence = failedRefreshCount;
				await expect.poll(() => failedRefreshCount, {timeout: 15_000}).toBeGreaterThan(failedRefreshCountAtFence);
				isRealtimeRefreshFirst = true;
			} catch (error) {
				realtimeRefreshHoldError = error;
			}
		};
		const observeTransfer = (route: Route) => {
			const activeRoute = (async () => {
				if (route.request().method() === "POST") await this.page.route(partyMatcher, failRefresh);
				const response = await route.fetch();
				if (route.request().method() === "POST" && response.ok()) {
					await pHoldReplyUntilRealtimeRefreshFails();
					transferPostCount++;
				}
				await route.fulfill({response});
			})();
			activeTransferRoutes.add(activeRoute);
			void activeRoute.then(
				() => activeTransferRoutes.delete(activeRoute),
				() => activeTransferRoutes.delete(activeRoute),
			);
			return activeRoute;
		};
		await this.page.route(transferMatcher, observeTransfer);
		try {
			await pWaitForCampaignReadsQuiescent();
			await this.page.locator("#campaign-transfer-form button[type='submit']").click();
			await expect.poll(() => transferPostCount).toBe(1);
			expect(realtimeRefreshHoldError, "the transfer reply must be held until a post-fence live refresh fails").toBeNull();
			expect(isRealtimeRefreshFirst).toBe(true);
			await expect.poll(() => failedRefreshCount).toBeGreaterThan(0);
			const retry = this.page.getByRole("button", {name: "Retry latest balances", exact: true});
			await expect(retry).toBeVisible();
			await expect(retry).toBeEnabled();
			await expect(this.page.locator("#campaign-transfer-form button[type='submit']")).toBeDisabled();
			shouldFailRefresh = false;
			await retry.click();
			await expect(this.page.locator("#campaign-transfer-form-status")).toHaveText("Latest balances loaded. You can send another transfer.");
			await expect(this.page.locator("#campaign-transfer-form button[type='submit']")).toBeEnabled();
		} finally {
			stopTrackingCampaignReads();
			await this.page.unroute(transferMatcher, observeTransfer).catch(() => undefined);
			await Promise.allSettled([...activeTransferRoutes]);
			await this.page.unroute(partyMatcher, failRefresh).catch(() => undefined);
		}

		await this.page.locator("#campaign-transfer-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-transfer-form-status")).toContainText("Transfer reserved.");
	}

	async expectTransferRefreshRecoveryAcrossAuthorizationFence ({
		campaignId,
		sourceName,
		targetName,
		itemName,
		quantity,
		onRetryRefreshHeld,
	}: {
		campaignId: string;
		sourceName: string;
		targetName: string;
		itemName: string;
		quantity: number;
		onRetryRefreshHeld: () => Promise<void>;
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: sourceName});
		await this.page.locator("#campaign-transfer-target").selectOption({label: targetName});
		const itemOption = this.page.locator("#campaign-transfer-entry option", {hasText: itemName}).first();
		await this.page.locator("#campaign-transfer-entry").selectOption(await itemOption.getAttribute("value") || "");
		await this.page.locator("#campaign-transfer-quantity").fill(`${quantity}`);

		const transferMatcher = `**/api/campaigns/${campaignId}/transfers`;
		const partyMatcher = `**/api/campaigns/${campaignId}/party-inventory`;
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: getCampaignApiUrl(campaignId, "/party-inventory"),
			reason: "This transfer-recovery helper fails party-stash refreshes with a synthetic 503 on purpose.",
		}));
		let transferRequestCount = 0;
		let transferPostCount = 0;
		let failedRefreshCount = 0;
		type RefreshPhase = "initial_failure" | "pre_fence_retry" | "post_fence_failure" | "manual_retry" | "complete";
		type HeldRefresh = {phase: "pre_fence_retry" | "manual_retry"; release: () => void; isReleased: boolean};
		let refreshPhase: RefreshPhase = "initial_failure";
		let releasedRefreshCount = 0;
		const heldSuccessfulRefreshes: HeldRefresh[] = [];
		const getHeldRefresh = (phase: HeldRefresh["phase"]) =>
			heldSuccessfulRefreshes.find(held => held.phase === phase);
		const releaseHeldRefresh = (held: HeldRefresh | undefined) => {
			if (!held || held.isReleased) return;
			held.isReleased = true;
			releasedRefreshCount++;
			held.release();
		};
		const releaseAllHeldRefreshes = () => {
			refreshPhase = "complete";
			for (const held of heldSuccessfulRefreshes) releaseHeldRefresh(held);
		};
		const pWaitForFailureQuiescence = async () => {
			const deadline = Date.now() + 10_000;
			let lastCount = failedRefreshCount;
			let stableSince = Date.now();
			while (Date.now() < deadline) {
				await this.page.waitForTimeout(100);
				if (failedRefreshCount !== lastCount) {
					lastCount = failedRefreshCount;
					stableSince = Date.now();
					continue;
				}
				if (lastCount > 0 && Date.now() - stableSince >= 500) return;
			}
			throw new Error(`Balance refresh failures did not quiesce (failed=${failedRefreshCount}).`);
		};
		const pWaitForHeldRefresh = async (phase: HeldRefresh["phase"], deadline: number) => {
			while (Date.now() < deadline) {
				const held = getHeldRefresh(phase);
				if (held) return held;
				await this.page.waitForTimeout(50);
			}
			throw new Error(`Timed out waiting for held ${phase} balance refresh (${await pGetDiagnostics()}).`);
		};
		const pGetRecoveryState = async () => ({
			retryText: await this.page.locator("#campaign-transfer-form-status button")
				.textContent({timeout: 100})
				.catch(() => null),
			hasRecovery: await this.page.locator("#campaign-transfer-form")
				.evaluate(form => !!(form as any)._hubTransferRefreshRecovery)
				.catch(() => false),
			statusText: await this.page.locator("#campaign-transfer-form-status").textContent().catch(() => null),
			isSubmitEnabled: await this.page.locator("#campaign-transfer-form button[type='submit']")
				.isEnabled()
				.catch(() => false),
		});
		const pGetDiagnostics = async () => {
			const recovery = await pGetRecoveryState();
			return JSON.stringify({
				phase: refreshPhase,
				transferRequestCount,
				transferPostCount,
				failedRefreshCount,
				heldRefreshCount: heldSuccessfulRefreshes.length,
				releasedRefreshCount,
				...recovery,
			});
		};
		const pWaitForRetryRecreated = async () => {
			const deadline = Date.now() + 15_000;
			while (Date.now() < deadline) {
				const recovery = await pGetRecoveryState();
				if (
					recovery.retryText === "Retry latest balances"
					&& recovery.hasRecovery
					&& !recovery.isSubmitEnabled
				) return;
				await this.page.waitForTimeout(50);
			}
			throw new Error(`Fenced retry was not recreated (${await pGetDiagnostics()}).`);
		};
		const failRefresh = async (route: Route) => {
			if (refreshPhase === "complete") return route.continue();
			const heldPhase = refreshPhase === "pre_fence_retry" || refreshPhase === "manual_retry"
				? refreshPhase
				: null;
			const retryText = heldPhase && !getHeldRefresh(heldPhase)
				? await this.page.locator("#campaign-transfer-form-status button").textContent({timeout: 100}).catch(() => null)
				: null;
			if (
				!heldPhase
				|| getHeldRefresh(heldPhase)
				|| retryText !== "Retrying..."
			) {
				failedRefreshCount++;
				return route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}}),
				});
			}
			let release = () => {};
			const gate = new Promise<void>(resolve => release = resolve);
			heldSuccessfulRefreshes.push({phase: heldPhase, release, isReleased: false});
			await gate;
			return route.continue();
		};
		const pClickRetryUntilHeld = async (
			phase: HeldRefresh["phase"],
			{isAllowSuccessfulDetachment = false} = {},
		): Promise<HeldRefresh | null> => {
			for (let attempt = 1; attempt <= 2; attempt++) {
				if (getHeldRefresh(phase)) {
					throw new Error(`Automatic balance traffic consumed ${phase} before the real retry click (${await pGetDiagnostics()}).`);
				}
				const retry = this.page.getByRole("button", {name: "Retry latest balances", exact: true});
				await expect(retry).toBeVisible();
				await expect(retry).toBeEnabled();
				if (getHeldRefresh(phase)) {
					throw new Error(`Automatic balance traffic consumed ${phase} while the real retry click was being prepared (${await pGetDiagnostics()}).`);
				}
				try {
					await retry.click({timeout: 5_000});
				} catch (error) {
					const held = getHeldRefresh(phase);
					const recovery = await pGetRecoveryState();
					if (
						isAllowSuccessfulDetachment
						&& recovery.statusText === "Latest balances loaded. You can send another transfer."
						&& recovery.isSubmitEnabled
					) return null;
					if (!held && attempt === 1 && recovery.retryText === "Retry latest balances") continue;
					throw new Error(`Retry click did not start ${phase} refresh (${await pGetDiagnostics()}).`, {cause: error});
				}
				try {
					const held = await pWaitForHeldRefresh(phase, Date.now() + 5_000);
					await expect(this.page.locator("#campaign-transfer-form-status button")).toHaveText("Retrying...");
					return held;
				} catch (error) {
					const recovery = await pGetRecoveryState();
					if (
						isAllowSuccessfulDetachment
						&& recovery.statusText === "Latest balances loaded. You can send another transfer."
						&& recovery.isSubmitEnabled
					) return null;
					if (attempt === 1 && recovery.retryText === "Retry latest balances") continue;
					throw new Error(`Retry did not start ${phase} refresh (${await pGetDiagnostics()}).`, {cause: error});
				}
			}
			throw new Error(`Retry attempts exhausted for ${phase} (${await pGetDiagnostics()}).`);
		};
		const observeTransfer = async (route: Route) => {
			if (route.request().method() === "POST") {
				transferRequestCount++;
				await this.page.route(partyMatcher, failRefresh);
			}
			const response = await route.fetch();
			if (route.request().method() === "POST" && response.ok()) transferPostCount++;
			await route.fulfill({response});
		};
		await this.page.route(transferMatcher, observeTransfer);
		try {
			const form = this.page.locator("#campaign-transfer-form");
			const submit = form.locator("button[type='submit']");
			for (let attempt = 1; attempt <= 2; attempt++) {
				if (attempt === 2 && transferRequestCount !== 0) break;
				await expect(submit).toBeEnabled();
				if (attempt === 2 && transferRequestCount !== 0) break;
				await submit.click();
				try {
					await expect.poll(() => transferRequestCount, {timeout: 5_000}).toBe(1);
					break;
				} catch (error) {
					const isEnabled = await submit.isEnabled();
					if (transferRequestCount !== 0) break;
					if (attempt === 1 && isEnabled) continue;
					const state = {
						attempt,
						transferRequestCount,
						transferPostCount,
						ariaBusy: await form.getAttribute("aria-busy"),
						status: await this.page.locator("#campaign-transfer-form-status").textContent().catch(() => null),
					};
					throw new Error(`Transfer submit did not issue exactly one request: ${JSON.stringify(state)}`, {cause: error});
				}
			}
			await expect.poll(() => transferRequestCount, {timeout: 15_000}).toBe(1);
			await expect.poll(() => transferPostCount, {timeout: 15_000}).toBe(1);
			await expect.poll(() => failedRefreshCount).toBeGreaterThan(0);
			const retry = this.page.getByRole("button", {name: "Retry latest balances", exact: true});
			await expect(retry).toBeVisible();
			await expect(retry).toBeEnabled();
			await expect(this.page.locator("#campaign-transfer-form button[type='submit']")).toBeDisabled();
			await pWaitForFailureQuiescence();
			refreshPhase = "pre_fence_retry";
			const preFenceRefresh = await pClickRetryUntilHeld("pre_fence_retry");
			if (!preFenceRefresh) throw new Error(`Pre-fence retry completed without the required held request (${await pGetDiagnostics()}).`);
			refreshPhase = "post_fence_failure";
			await onRetryRefreshHeld();
			releaseHeldRefresh(preFenceRefresh);
			await pWaitForRetryRecreated();
			const deferredRetry = this.page.getByRole("button", {name: "Retry latest balances", exact: true});
			await expect(deferredRetry).toBeVisible();
			await expect(deferredRetry).toHaveText("Retry latest balances");
			await expect(deferredRetry).toBeEnabled();
			await expect.poll(() => this.page.locator("#campaign-transfer-form").evaluate(form => !!(form as any)._hubTransferRefreshRecovery)).toBe(true);
			await pWaitForFailureQuiescence();
			refreshPhase = "manual_retry";
			const manualRefresh = await pClickRetryUntilHeld("manual_retry", {isAllowSuccessfulDetachment: true});
			if (manualRefresh) releaseHeldRefresh(manualRefresh);
			await expect(this.page.locator("#campaign-transfer-form-status")).toHaveText("Latest balances loaded. You can send another transfer.");
			await expect(this.page.locator("#campaign-transfer-form button[type='submit']")).toBeEnabled();
			expect(heldSuccessfulRefreshes.map(held => held.phase)).toEqual(manualRefresh
				? ["pre_fence_retry", "manual_retry"]
				: ["pre_fence_retry"]);
			expect(releasedRefreshCount).toBe(manualRefresh ? 2 : 1);
			refreshPhase = "complete";
		} finally {
			releaseAllHeldRefreshes();
			await this.page.unroute(transferMatcher, observeTransfer).catch(() => undefined);
			await this.page.unroute(partyMatcher, failRefresh).catch(() => undefined);
		}
	}

	async acceptFirstPendingTransfer ({
		campaignId,
		expectedText,
		expectedAbsentText = [],
		buttonName = "Accept",
	}: {
		campaignId: string;
		expectedText: string[];
		expectedAbsentText?: string[];
		buttonName?: "Accept" | "Approve";
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const transfers = this.page.locator("#campaign-pending-transfers .hub-data-row");
		const transferCount = await transfers.count();
		const transfer = transfers.first();
		for (const text of expectedText) await expect(transfer).toContainText(text);
		for (const text of expectedAbsentText) await expect(transfer).not.toContainText(text);
		const button = transfer.getByRole("button", {name: buttonName, exact: true});
		await expect(button).toBeVisible();
		await button.click();
		await expect(transfers).toHaveCount(transferCount - 1);
	}

	async approveStashRequestAndExpectCompetingRequestCleared ({
		campaignId, expectedText,
	}: {campaignId: string; expectedText: string[]}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const transfers = this.page.locator("#campaign-pending-transfers .hub-data-row");
		await expect(transfers).toHaveCount(2);
		const winner = transfers.first();
		for (const text of expectedText) await expect(winner).toContainText(text);
		await winner.getByRole("button", {name: "Approve", exact: true}).click();
		await expect(transfers).toHaveCount(0);
	}

	async resolveFirstPendingTransferAfterCommittedRefreshFailure ({
		campaignId,
		expectedText,
		buttonName,
	}: {
		campaignId: string;
		expectedText: string[];
		buttonName: "Accept" | "Approve" | "Decline" | "Reject";
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const transfers = this.page.locator("#campaign-pending-transfers .hub-data-row");
		const transferCount = await transfers.count();
		const transfer = transfers.first();
		for (const text of expectedText) await expect(transfer).toContainText(text);

		const resolveMatcher = `**/api/campaigns/${campaignId}/transfers/*/resolve`;
		const partyMatcher = `**/api/campaigns/${campaignId}/party-inventory`;
		allowHubConsoleErrors(
			hubResourceFailure({
				status: 503,
				url: getCampaignApiUrl(campaignId, "/party-inventory"),
				reason: "This transfer-resolution helper fails the post-resolution party-stash refresh with a synthetic 503 on purpose.",
			}),
			hubResourceFailure({
				status: 503,
				url: getCampaignApiUrl(campaignId, "/transfers/[^/?#]+/resolve"),
				reason: "This transfer-resolution helper may replace the committed resolution response with a synthetic 503 on purpose.",
			}),
		);
		const idempotencyKeys: string[] = [];
		let failedRefreshCount = 0;
		let shouldFailRefresh = true;
		const failRefresh = (route: Route) => {
			if (!shouldFailRefresh) return route.continue();
			failedRefreshCount++;
			return route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}}),
			});
		};
		const observeResolution = async (route: Route) => {
			idempotencyKeys.push(route.request().headers()["idempotency-key"]);
			await this.page.route(partyMatcher, failRefresh);
			const response = await route.fetch();
			expect(response.ok()).toBe(true);
			await route.fulfill({response});
		};
		await this.page.route(resolveMatcher, observeResolution);
		try {
			await transfer.getByRole("button", {name: buttonName, exact: true}).click();
			await expect.poll(() => failedRefreshCount).toBeGreaterThan(0);
			await expect(transfer).toContainText(["Accept", "Approve"].includes(buttonName) ? "Transfer complete." : "was rejected.");
			await expect(transfer).toContainText("The latest transfer state could not be loaded.");
			await expect(transfer).not.toContainText("up to date");
			await expect(transfer.getByRole("button", {name: buttonName, exact: true})).toHaveCount(0);
			const retry = transfer.getByRole("button", {name: "Retry inbox refresh", exact: true});
			await expect(retry).toBeVisible();
			shouldFailRefresh = false;
			await retry.click();
			await expect(transfers).toHaveCount(transferCount - 1);
			expect(idempotencyKeys).toHaveLength(1);
		} finally {
			await this.page.unroute(resolveMatcher, observeResolution);
			await this.page.unroute(partyMatcher, failRefresh);
		}
	}

	async resolveFirstPendingTransferAfterLostResponse ({
		campaignId,
		expectedText,
		buttonName,
	}: {
		campaignId: string;
		expectedText: string[];
		buttonName: "Accept" | "Approve" | "Decline" | "Reject";
	}): Promise<void> {
		await this.gotoCampaign(campaignId);
		const transfers = this.page.locator("#campaign-pending-transfers .hub-data-row");
		const transferCount = await transfers.count();
		const transfer = transfers.first();
		for (const text of expectedText) await expect(transfer).toContainText(text);

		const resolveMatcher = `**/api/campaigns/${campaignId}/transfers/*/resolve`;
		const partyMatcher = `**/api/campaigns/${campaignId}/party-inventory`;
		allowHubConsoleErrors(
			hubResourceFailure({
				status: 503,
				url: getCampaignApiUrl(campaignId, "/party-inventory"),
				reason: "This transfer-resolution helper fails the post-resolution party-stash refresh with a synthetic 503 on purpose.",
			}),
			hubResourceFailure({
				status: 503,
				url: getCampaignApiUrl(campaignId, "/transfers/[^/?#]+/resolve"),
				reason: "This transfer-resolution helper may replace the committed resolution response with a synthetic 503 on purpose.",
			}),
		);
		const idempotencyKeys: string[] = [];
		const resolutionBodies: string[] = [];
		let attempt = 0;
		let failedRefreshCount = 0;
		let shouldFailRefresh = true;
		const failRefresh = (route: Route) => {
			if (!shouldFailRefresh) return route.continue();
			failedRefreshCount++;
			return route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}}),
			});
		};
		const loseFirstResponse = async (route: Route) => {
			const body = route.request().postData();
			if (!body) {
				await route.continue();
				return;
			}
			idempotencyKeys.push(route.request().headers()["idempotency-key"]);
			resolutionBodies.push(body);
			if (++attempt === 1) {
				await this.page.route(partyMatcher, failRefresh);
				const committed = await route.fetch();
				expect(committed.ok()).toBe(true);
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}}),
				});
				return;
			}
			await route.continue();
		};
		await this.page.route(resolveMatcher, loseFirstResponse);
		try {
			const decision = transfer.getByRole("button", {name: buttonName, exact: true});
			await decision.click();
			await expect.poll(() => failedRefreshCount).toBeGreaterThan(0);
			await expect(transfer).toContainText("outcome is not yet confirmed");
			await expect(transfer.getByRole("button", {name: "Retry inbox refresh", exact: true})).toBeVisible();
			await expect(decision).toBeEnabled();
			const oppositeName = {
				Accept: "Reject",
				Approve: "Decline",
				Decline: "Approve",
				Reject: "Accept",
			}[buttonName];
			await expect(transfer.getByRole("button", {name: oppositeName, exact: true})).toBeDisabled();

			shouldFailRefresh = false;
			await decision.click();
			await expect(transfers).toHaveCount(transferCount - 1);
			expect(idempotencyKeys.length).toBeGreaterThanOrEqual(2);
			expect(new Set(idempotencyKeys)).toEqual(new Set([idempotencyKeys[0]]));
			expect(new Set(resolutionBodies)).toEqual(new Set([resolutionBodies[0]]));
		} finally {
			await this.page.unroute(resolveMatcher, loseFirstResponse);
			await this.page.unroute(partyMatcher, failRefresh);
		}
	}

	async expectTransferItemAvailable ({sourceName, itemName}: {sourceName: string; itemName: string}): Promise<void> {
		await this.openCampaignWorkbench();
		await this.page.locator("#campaign-transfer-source").selectOption({label: sourceName});
		await expect(this.page.locator("#campaign-transfer-entry option", {hasText: itemName})).toContainText("available");
	}

	async getPartyInventory (campaignId: string): Promise<any> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/party-inventory`);
		expect(response.ok()).toBe(true);
		return (await response.json()).partyInventory;
	}

	async expectInventoryWorkspace ({
		role, itemName, quantity, ownedNames = [], gold,
	}: {
		role: "dm" | "co_dm" | "player" | "spectator";
		itemName?: string;
		quantity?: number;
		ownedNames?: string[];
		gold?: number;
	}): Promise<void> {
		const root = this.page.locator("#campaign-inventory-workspace");
		await expect(root).toBeVisible();
		await expect(root).toHaveAttribute("aria-busy", "false");
		await expect(root.locator("[data-inventory-status]")).toHaveText("Shared supplies are up to date.");
		const actions = root.locator("[data-inventory-actions]");
		if (role === "dm" || role === "co_dm") {
			await expect(actions.getByRole("link", {name: "Move items or currency", exact: true})).toBeVisible();
			await expect(actions.getByRole("link", {name: "Award items", exact: true})).toBeVisible();
			await expect(actions.getByRole("link", {name: /Review transfers/})).toBeVisible();
		} else {
			await expect(actions.getByRole("link", {name: "Move items or currency", exact: true})).toHaveCount(0);
			await expect(actions.getByRole("link", {name: "Award items", exact: true})).toHaveCount(0);
			await expect(actions.getByRole("link")).toHaveCount(role === "player" ? ownedNames.length : 0);
			for (const name of ownedNames) await expect(actions.getByRole("link", {name: `Open ${name} Sheet`, exact: true})).toBeVisible();
		}
		if (itemName && quantity != null) await expect(root.locator("[data-inventory-items] .hub-data-row", {hasText: itemName})).toContainText(`${quantity} × ${itemName}`);
		if (gold != null) await expect(root.locator("[data-inventory-currency]")).toContainText(`${gold} GP`);
		await expect(root).not.toContainText("Withdraw");
	}

	async moveInventoryWorkspaceItem ({
		sourceName, targetName, itemName, quantity, currency = {},
	}: {
		sourceName: string;
		targetName: string;
		itemName: string;
		quantity: number;
		currency?: Partial<Record<"cp" | "sp" | "ep" | "gp" | "pp", number>>;
	}): Promise<void> {
		await this.page.locator("[data-inventory-actions]").getByRole("link", {name: "Move items or currency", exact: true}).click();
		await this.page.locator("#campaign-transfer-source").selectOption({label: sourceName});
		await this.page.locator("#campaign-transfer-target").selectOption({label: targetName});
		const option = this.page.locator("#campaign-transfer-entry option", {hasText: itemName}).first();
		await this.page.locator("#campaign-transfer-entry").selectOption(await option.getAttribute("value") || "");
		await this.page.locator("#campaign-transfer-quantity").fill(`${quantity}`);
		for (const type of ["cp", "sp", "ep", "gp", "pp"]) await this.page.locator(`#campaign-transfer-${type}`).fill(`${currency[type] || 0}`);
		await this.page.locator("#campaign-transfer-form button[type='submit']").click();
		await expect(this.page.locator("#campaign-transfer-form-status")).toContainText("Transfer complete.");
	}

	async expectInventoryWorkspaceDraftSurvives (trigger: () => Promise<void>): Promise<void> {
		const search = this.page.locator("#campaign-inventory-search");
		await search.fill("Rations");
		await this.page.locator("[data-inventory-actions]").getByRole("link", {name: "Move items or currency", exact: true}).click();
		await this.page.locator("#campaign-transfer-source").selectOption({label: "Party inventory"});
		const option = this.page.locator("#campaign-transfer-entry option", {hasText: "Rations"}).first();
		await this.page.locator("#campaign-transfer-entry").selectOption(await option.getAttribute("value") || "");
		await this.page.locator("#campaign-transfer-quantity").fill("2");
		await this.page.locator("#campaign-transfer-gp").fill("3");
		await this.page.locator("#campaign-transfer-quantity").focus();
		await trigger();
		await expect(this.page.locator("[data-inventory-items] .hub-data-row", {hasText: "Rations"})).toContainText("6 × Rations");
		await expect(search).toHaveValue("Rations");
		await expect(this.page.locator("#campaign-transfer-quantity")).toHaveValue("2");
		await expect(this.page.locator("#campaign-transfer-gp")).toHaveValue("3");
		await expect(this.page.locator("#campaign-transfer-quantity")).toBeFocused();
	}

	async approveInventoryWorkspaceRequest (characterName: string): Promise<void> {
		await this.page.locator("[data-inventory-actions]").getByRole("link", {name: /Review transfers/}).click();
		const request = this.page.locator("#campaign-pending-transfers .hub-data-row", {hasText: characterName});
		await expect(request).toContainText("requests");
		await expect(request).toContainText("DM approval");
		await request.getByRole("button", {name: "Approve", exact: true}).click();
		await expect(request).toHaveCount(0);
	}

	/** The already-open workspace converges on the stash; zero means the empty-stash state. */
	async expectInventoryWorkspaceStashQuantity ({itemName, quantity}: {itemName: string; quantity: number}): Promise<void> {
		const root = this.page.locator("#campaign-inventory-workspace");
		if (quantity === 0) {
			await expect(root.locator("[data-inventory-empty]")).toContainText("shared stash is empty", {timeout: 20_000});
			await expect(root.locator("[data-inventory-items] .hub-data-row", {hasText: itemName})).toHaveCount(0);
			return;
		}
		await expect(root.locator("[data-inventory-items] .hub-data-row", {hasText: itemName}))
			.toContainText(`${quantity} × ${itemName}`, {timeout: 20_000});
	}

	/** The DM inbox on the already-open campaign page converges on the pending transfers without navigation. */
	async expectPendingTransferRows (count: number): Promise<void> {
		await expect(this.page.locator("#campaign-pending-transfers .hub-data-row")).toHaveCount(count, {timeout: 20_000});
	}

	/** Counts full document loads from now on; same-document updates and hash links do not count. */
	watchDocumentLoads (): {count: () => number; stop: () => void} {
		let loads = 0;
		const listener = () => { loads++; };
		this.page.on("domcontentloaded", listener);
		return {count: () => loads, stop: () => this.page.off("domcontentloaded", listener)};
	}

	async openInventoryWorkspaceSheet (characterName: string): Promise<void> {
		await this.page.locator("[data-inventory-actions]").getByRole("link", {name: `Open ${characterName} Sheet`, exact: true}).click();
		await expect(this.page.locator("#charsheet-campaign")).toContainText("Online · changes sync to this campaign", {timeout: 30_000});
	}

	watchInventoryWorkspaceCharacterReads (): {paths: string[]; stop: () => void} {
		const paths: string[] = [];
		const listener = (request: Request) => {
			const path = new URL(request.url()).pathname;
			if (request.method() === "GET" && /^\/api\/characters\/[^/]+$/.test(path)) paths.push(path);
		};
		this.page.on("request", listener);
		return {paths, stop: () => this.page.off("request", listener)};
	}

	async expectInventoryWorkspaceAccessLoss ({
		campaignId, startRefresh, revokeAccess,
	}: {
		campaignId: string;
		startRefresh: () => Promise<void>;
		revokeAccess: () => Promise<void>;
	}): Promise<void> {
		const matcher = `**/api/campaigns/${campaignId}/party-inventory`;
		let isHeld = false;
		let isReleased = false;
		let release = () => {};
		const gate = new Promise<void>(resolve => release = resolve);
		const holdRead = async (route: Route) => {
			const response = await route.fetch();
			isHeld = true;
			await gate;
			await route.fulfill({response}).catch(() => undefined);
			isReleased = true;
		};
		await this.page.route(matcher, holdRead);
		try {
			await startRefresh();
			await expect.poll(() => isHeld).toBe(true);
			await revokeAccess();
			await expect(this.page.locator("#campaign-content")).toBeHidden();
			await expect(this.page.locator("#campaign-content")).toBeEmpty();
			release();
			await expect.poll(() => isReleased).toBe(true);
			await expect(this.page.locator("body")).not.toContainText("Rations");
			await expect(this.page.locator("[data-inventory-actions] a")).toHaveCount(0);
		} finally {
			release();
			await this.page.unroute(matcher, holdRead);
		}
	}

	async expectInventoryWorkspaceInitialReadRetry (campaignId: string): Promise<void> {
		const matcher = `**/api/campaigns/${campaignId}/party-inventory`;
		let shouldFail = true;
		const mutations: string[] = [];
		const onRequest = (request: Request) => {
			const path = new URL(request.url()).pathname;
			if (request.method() !== "GET" && /\/(?:transfers|item-awards)(?:\/|$)/.test(path)) mutations.push(path);
		};
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: getCampaignApiUrl(campaignId, "/party-inventory"),
			reason: "expectInventoryWorkspaceInitialReadRetry fails the first stash read with a synthetic 503 on purpose.",
		}));
		const failRead = (route: Route) => shouldFail
			? route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: {code: "NETWORK_UNAVAILABLE"}})})
			: route.continue();
		this.page.on("request", onRequest);
		await this.page.route(matcher, failRead);
		try {
			await this.gotoCampaign(campaignId);
			await expect(this.page.locator("[data-inventory-status]")).toContainText("Shared supplies could not be loaded");
			await expect(this.page.locator("[data-inventory-actions] a")).toHaveCount(0);
			shouldFail = false;
			await this.page.locator("[data-inventory-retry]").click();
			await this.expectInventoryWorkspace({role: "dm", itemName: "Rations", quantity: 2});
			await this.page.locator("[data-inventory-actions]").getByRole("link", {name: "Move items or currency", exact: true}).click();
			await expect(this.page.locator("#campaign-transfer-form button[type='submit']")).toBeEnabled();
			await expect(this.page.locator("#campaign-transfer-form-status")).not.toContainText("could not be loaded");
			expect(mutations).toEqual([]);
		} finally {
			this.page.off("request", onRequest);
			await this.page.unroute(matcher, failRead);
		}
	}

	async moveCharacterItemToPartyViaApi ({
		campaignId, characterId, entryId, quantity,
	}: {campaignId: string; characterId: string; entryId: string; quantity: number}): Promise<void> {
		const party = await this.getPartyInventory(campaignId);
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/transfers`, {
			headers: await this.getMutationHeaders(),
			data: {
				sourceKind: "character",
				sourceId: characterId,
				targetKind: "party_inventory",
				targetId: party.id,
				payload: {items: [{entryId, quantity}]},
			},
		});
		expect(response.ok(), await response.text()).toBe(true);
		expect((await response.json()).transfer.status).toBe("committed");
	}

	async expectStaleCharacterUrlCanonicalized ({
		characterId,
		staleCampaignId,
		canonicalCampaignId,
	}: {
		characterId: string;
		staleCampaignId: string;
		canonicalCampaignId: string;
	}): Promise<void> {
		await this.page.goto(`/charactersheet.html?id=${encodeURIComponent(characterId)}&hubCampaign=${encodeURIComponent(staleCampaignId)}`);
		await this.page.waitForURL(url => url.searchParams.get("hubCampaign") === canonicalCampaignId, {timeout: 30_000});
		await expect(this.page.locator("#charsheet-campaign"))
			.toContainText("Online · changes sync to this campaign", {timeout: 30_000});
	}

	async revokeOtherSession (): Promise<string> {
		const sessions = await (await this.page.request.get("/api/account/sessions")).json();
		const target = sessions.sessions.find((session: any) => !session.isCurrent && !session.revokedAt);
		expect(target).toBeTruthy();
		const response = await this.page.request.post(`/api/account/sessions/${target.id}/revoke`, {
			headers: await this.getMutationHeaders(),
		});
		expect(response.ok()).toBe(true);
		return target.id;
	}

	async removeMember ({campaignId, displayName}: {campaignId: string; displayName: string}): Promise<void> {
		await this.gotoCampaign(campaignId);
		await this.openCampaignDisclosure("People and invitations");
		const row = this.page.locator("#campaign-member-list .hub-data-row", {hasText: displayName});
		this.page.once("dialog", dialog => dialog.accept());
		await row.locator("button", {hasText: "Remove"}).click();
		await expect(row).toBeHidden();
	}

	async archiveCampaign (campaignId: string): Promise<void> {
		const response = await this.page.request.post(`/api/campaigns/${encodeURIComponent(campaignId)}/archive`, {
			headers: await this.getMutationHeaders(),
			data: {},
		});
		expect(response.ok()).toBe(true);
	}

	async changeMemberRoleViaApi ({
		campaignId,
		displayName,
		role,
	}: {
		campaignId: string;
		displayName: string;
		role: "co_dm" | "player" | "spectator";
	}): Promise<void> {
		const response = await this.page.request.get(`/api/campaigns/${encodeURIComponent(campaignId)}/members`);
		expect(response.ok()).toBe(true);
		const members = (await response.json()).members as Array<{id: string; displayName: string}>;
		const membership = members.find(member => member.displayName === displayName);
		expect(membership, `Expected campaign membership for ${displayName}`).toBeTruthy();
		const roleResponse = await this.page.request.patch(
			`/api/campaigns/${encodeURIComponent(campaignId)}/members/${encodeURIComponent(membership!.id)}`,
			{
				headers: await this.getMutationHeaders(),
				data: {role},
			},
		);
		expect(roleResponse.ok()).toBe(true);
	}

	async requestDeletion (): Promise<void> {
		const response = await this.page.request.post("/api/account/deletion/request", {
			headers: await this.getMutationHeaders(),
			data: {confirmation: "DELETE"},
		});
		expect(response.ok()).toBe(true);
	}

	async cancelDeletion (): Promise<void> {
		const response = await this.page.request.post("/api/account/deletion/cancel", {
			headers: await this.getMutationHeaders(),
		});
		expect(response.ok()).toBe(true);
	}

	// #region Active campaign selection (ADR 0013)

	/** Read the durable device-local selection record, or `null` when nothing is stored. */
	async getActiveCampaignRecord (): Promise<ActiveCampaignRecord | null> {
		for (let attempt = 0; ; ++attempt) {
			try {
				return await this.page.evaluate(() => {
					const raw = window.localStorage.getItem("hub.activeCampaign.v1");
					if (!raw) return null;
					try {
						return JSON.parse(raw);
					} catch {
						return null;
					}
				});
			} catch (error) {
				if (attempt >= 2 || !String(error).includes("Execution context was destroyed")) throw error;
				await this.page.waitForLoadState("domcontentloaded").catch(() => {});
			}
		}
	}

	/** Poll until the stored selection satisfies `predicate`, so tests never sleep on a fixed timer. */
	async waitForActiveCampaign (predicate: (record: ActiveCampaignRecord | null) => boolean, timeout = 10_000): Promise<ActiveCampaignRecord | null> {
		await expect.poll(async () => predicate(await this.getActiveCampaignRecord()), {timeout}).toBe(true);
		return this.getActiveCampaignRecord();
	}

	async waitForSelectedCampaign (campaignId: string, timeout = 10_000): Promise<void> {
		await this.waitForActiveCampaign(record => record?.state === "selected" && record?.campaignId === campaignId, timeout);
	}

	async waitForClearedSelection (timeout = 10_000): Promise<void> {
		await this.waitForActiveCampaign(record => record?.state === "cleared", timeout);
	}

	async expectCampaignSwitcher ({
		campaignName,
		state = null,
	}: {
		campaignName: string;
		state?: string | null;
	}): Promise<void> {
		const switcher = this.page.locator(".hub-context-switcher");
		await expect(switcher).toBeVisible({timeout: 30_000});
		await expect(switcher.getByRole("combobox", {name: "Active campaign context"}))
			.toHaveValue(await switcher.locator("option", {hasText: campaignName}).getAttribute("value") || "");
		await expect(switcher.getByRole("status")).toContainText(campaignName);
		if (state) await expect(switcher).toHaveAttribute("data-state", state);
	}

	async expectCampaignSwitcherResponsive (): Promise<void> {
		for (const viewport of [{width: 390, height: 844}, {width: 844, height: 390}]) {
			await this.page.setViewportSize(viewport);
			const audit = await this.page.locator(".hub-context-switcher").evaluate(element => {
				const select = element.querySelector("select");
				const rect = select?.getBoundingClientRect();
				return {
					clientWidth: document.documentElement.clientWidth,
					scrollWidth: document.documentElement.scrollWidth,
					selectHeight: rect?.height || 0,
					ariaLabel: select?.getAttribute("aria-label"),
					statusLive: element.querySelector("[role='status']")?.getAttribute("aria-live"),
				};
			});
			expect(audit.scrollWidth).toBeLessThanOrEqual(audit.clientWidth);
			expect(audit.selectHeight).toBeGreaterThanOrEqual(44);
			expect(audit.ariaLabel).toBe("Active campaign context");
			expect(audit.statusLive).toBe("polite");
		}
		await this.page.setViewportSize({width: 1280, height: 720});
	}

	async selectLocalCampaignContext (): Promise<void> {
		await this.page.getByRole("combobox", {name: "Active campaign context"}).selectOption("__local__");
		await this.waitForClearedSelection();
	}

	async selectCampaignContext (campaignId: string): Promise<void> {
		await this.page.getByRole("combobox", {name: "Active campaign context"}).selectOption(campaignId);
		await this.waitForSelectedCampaign(campaignId);
	}

	async gotoOrdinaryPageWithCampaignContext ({path, campaignId}: {path: string; campaignId: string}): Promise<void> {
		await this.page.goto(path);
		await this.page.waitForFunction(
			expected => (window as any).HubCampaignPageContext?.campaignId === expected,
			campaignId,
			{timeout: 60_000},
		);
		await expect(this.page.getByRole("combobox", {name: "Active campaign context"})).toBeVisible();
	}

	async openBareCharacterSheetDefault (campaignId: string): Promise<void> {
		await this.page.goto("/charactersheet.html");
		await this.page.waitForURL(url => url.searchParams.get("hubCampaign") === campaignId, {timeout: 60_000});
		await this.page.waitForFunction(() => !!(window as any).charSheet, undefined, {timeout: 60_000});
	}

	async openLocalCharacterSheet (): Promise<void> {
		await this.page.goto("/charactersheet.html?local=1");
		await this.page.waitForFunction(() => !!(window as any).charSheet, undefined, {timeout: 60_000});
		expect(new URL(this.page.url()).searchParams.get("local")).toBe("1");
		expect(await this.page.evaluate(() => (window as any).charSheet?._isHubCharacter)).toBe(false);
		expect(await this.getCampaignSettingsOverlay()).toBeNull();
	}

	async openBareDmScreenDefault (campaignId: string): Promise<void> {
		await this.page.goto("/dmscreen.html");
		await this.page.waitForURL(url => url.searchParams.get("hubCampaign") === campaignId, {timeout: 60_000});
		await this.page.waitForFunction(() => !!(window as any).DM_SCREEN, undefined, {timeout: 60_000});
	}

	async openLocalDmScreen (): Promise<void> {
		await this.page.goto("/dmscreen.html?local=1");
		await this.page.waitForFunction(() => !!(window as any).DM_SCREEN, undefined, {timeout: 60_000});
		expect(new URL(this.page.url()).searchParams.get("local")).toBe("1");
		expect(await this.page.evaluate(() => !!(window as any).DM_SCREEN?._workspaceRepository?.campaignId)).toBe(false);
	}

	async revalidatePrivateSurfaceCampaignAccess (): Promise<void> {
		await this.page.evaluate(async () => {
			const coordinator = (window as any).charSheet?._hubActiveCampaign
				|| (window as any).DM_SCREEN_ACTIVE_CAMPAIGN;
			if (!coordinator) throw new Error("Private surface campaign coordinator is unavailable.");
			await coordinator.pRevalidate({trigger: "access_loss"});
		});
	}

	async expectPrivateCharacterConcealed (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => ({
				id: (window as any).charSheet?._currentCharacterId,
				name: (window as any).charSheet?._state?._data?.name,
			})),
			{timeout: 30_000},
		).toEqual({id: null, name: ""});
		await expect(this.page.getByRole("alert")).toContainText("Campaign access ended");
	}

	async expectPrivateCharacterOpen (name: string): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => (window as any).charSheet?._state?._data?.name),
			{timeout: 30_000},
		).toBe(name);
	}

	async startDeferredCharacterConflictSave (): Promise<void> {
		await this.page.evaluate(() => {
			const sheet = (window as any).charSheet;
			const repository = sheet?._characterRepository;
			if (!sheet || !repository) throw new Error("Character Sheet repository is unavailable.");

			let release;
			const gate = new Promise<void>(resolve => release = resolve);
			const privateDocument = sheet._state.toJson();
			const originalUpsert = repository.pUpsert;
			const originalResolveConflict = repository.pResolveConflict;
			const originalPrompt = (window as any).InputUiUtil.pGetUserBoolean;
			const operation = {
				started: false,
				promptCount: 0,
				resolveCount: 0,
				release,
				promise: null as Promise<unknown> | null,
			};
			(window as any).__hubDeferredCharacterSave = operation;

			repository.pUpsert = async () => {
				operation.started = true;
				await gate;
				throw Object.assign(new Error("Character changed on another device."), {
					code: "CHARACTER_CONFLICT",
					recovery: {local: privateDocument, server: privateDocument},
				});
			};
			repository.pResolveConflict = async () => {
				operation.resolveCount++;
				return privateDocument;
			};
			(window as any).InputUiUtil.pGetUserBoolean = async () => {
				operation.promptCount++;
				return false;
			};

			operation.promise = sheet._saveCurrentCharacter()
				.finally(() => {
					repository.pUpsert = originalUpsert;
					repository.pResolveConflict = originalResolveConflict;
					(window as any).InputUiUtil.pGetUserBoolean = originalPrompt;
				});
		});
		await this.page.waitForFunction(() => (window as any).__hubDeferredCharacterSave?.started, undefined, {timeout: 30_000});
	}

	async releaseDeferredCharacterConflictSave (): Promise<{promptCount: number; resolveCount: number; name: string; characterId: string | null}> {
		return this.page.evaluate(async () => {
			const operation = (window as any).__hubDeferredCharacterSave;
			if (!operation?.promise || !operation.release) throw new Error("Deferred Character Sheet save is unavailable.");
			operation.release();
			await operation.promise;
			return {
				promptCount: operation.promptCount,
				resolveCount: operation.resolveCount,
				name: (window as any).charSheet?._state?._data?.name,
				characterId: (window as any).charSheet?._currentCharacterId ?? null,
			};
		});
	}

	async startDeferredDmWorkspaceConflictSave (): Promise<void> {
		await this.page.evaluate(async () => {
			const board = (window as any).DM_SCREEN;
			const repository = board?._workspaceRepository;
			if (!board || !repository) throw new Error("DM workspace repository is unavailable.");

			let release;
			const gate = new Promise<void>(resolve => release = resolve);
			const originalSet = repository.pSet;
			const originalResolveConflict = repository.pResolveConflict;
			const originalPrompt = (window as any).InputUiUtil.pGetUserBoolean;
			const state = board.getSaveableState();
			const resolved = {
				...state,
				w: state.w || 3,
				h: state.h || 2,
				sla: "1",
				sls: {
					"1": {
						ps: [{x: 0, y: 0, w: 1, h: 1, t: 99, r: "Private panel"}],
						ex: [],
					},
				},
			};
			const operation = {
				started: false,
				promptCount: 0,
				resolveCount: 0,
				release,
				promise: null as Promise<unknown> | null,
			};
			(window as any).__hubDeferredDmSave = operation;

			repository.pSet = async () => {
				operation.started = true;
				await gate;
				throw Object.assign(new Error("Workspace changed on another device."), {
					code: "WORKSPACE_CONFLICT",
					recovery: {local: resolved, server: resolved},
				});
			};
			repository.pResolveConflict = async () => {
				operation.resolveCount++;
				return resolved;
			};
			(window as any).InputUiUtil.pGetUserBoolean = async () => {
				operation.promptCount++;
				return false;
			};

			const {pDoDmScreenWorkspaceSave} = await import("/js/dmscreen/dmscreen-workspace-persistence.js");
			operation.promise = pDoDmScreenWorkspaceSave({
				board,
				saveGeneration: board._saveGeneration,
			}).finally(() => {
				repository.pSet = originalSet;
				repository.pResolveConflict = originalResolveConflict;
				(window as any).InputUiUtil.pGetUserBoolean = originalPrompt;
			});
		});
		await this.page.waitForFunction(() => (window as any).__hubDeferredDmSave?.started, undefined, {timeout: 30_000});
	}

	async releaseDeferredDmWorkspaceConflictSave (): Promise<{promptCount: number; resolveCount: number; panelCount: number}> {
		return this.page.evaluate(async () => {
			const operation = (window as any).__hubDeferredDmSave;
			if (!operation?.promise || !operation.release) throw new Error("Deferred DM workspace save is unavailable.");
			operation.release();
			await operation.promise;
			return {
				promptCount: operation.promptCount,
				resolveCount: operation.resolveCount,
				panelCount: Object.keys((window as any).DM_SCREEN?.panels || {}).length,
			};
		});
	}

	async expectPrivateDmWorkspaceConcealed (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => ({
				panelCount: Object.keys((window as any).DM_SCREEN?.panels || {}).length,
				projectionCount: (window as any).DM_SCREEN?._hubCharacterProjections?.length || 0,
			})),
			{timeout: 30_000},
		).toEqual({panelCount: 0, projectionCount: 0});
		await expect(this.page.locator(".dm-screen")).toContainText("Campaign access ended");
	}

	async clearActiveCampaignStorage (): Promise<void> {
		await this.page.evaluate(() => window.localStorage.removeItem("hub.activeCampaign.v1"));
	}

	/**
	 * Click Sign out and capture whether the durable selection was already a tombstone at the
	 * moment the logout request left the page.
	 */
	async signOutCapturingSelectionAtRequest (): Promise<ActiveCampaignRecord | null> {
		let recordAtRequest: ActiveCampaignRecord | null = null;
		let captureError: unknown = null;
		const routePattern = "**/api/logout";
		const onRoute = async (route: Route) => {
			try {
				recordAtRequest = await this.getActiveCampaignRecord();
			} catch (error) {
				captureError = error;
			} finally {
				await route.continue();
			}
		};
		await this.page.route(routePattern, onRoute);
		try {
			await this.page.locator("#hub-logout").click();
			await expect.poll(() => captureError !== null || recordAtRequest !== null, {timeout: 10_000}).toBe(true);
			if (captureError) throw captureError;
		} finally {
			await this.page.unroute(routePattern, onRoute);
		}
		return recordAtRequest;
	}

	async expectSignedOutView (): Promise<void> {
		await expect(this.page.locator("#hub-signed-out")).toBeVisible({timeout: 30_000});
		await expect(this.page.locator("#hub-signed-in")).toBeHidden();
	}

	/**
	 * Sign out successfully, but keep the page: the post-logout navigation is cancelled, so the still-open
	 * signed-out document can be frozen into and restored from the back/forward cache deterministically
	 * (with persisted `pagehide`/`pageshow`, exactly as the browser dispatches them).
	 * Returns once the restore was dispatched, with whether private content was hidden while frozen.
	 */
	async signOutAndRestoreFromBfcacheInPlace (): Promise<{isConcealedWhileFrozen: boolean}> {
		const navigationPattern = "**/hub.html";
		let markNavigationCancelled = () => {};
		const navigationCancelled = new Promise<void>(resolve => { markNavigationCancelled = resolve; });
		const onNavigationRoute = async (route: Route) => {
			const request = route.request();
			if (!request.isNavigationRequest() || request.frame() !== this.page.mainFrame()) return route.continue().catch(() => {});
			await route.abort("aborted");
			markNavigationCancelled();
		};
		await this.page.route(navigationPattern, onNavigationRoute);
		try {
			const logoutResponse = this.page.waitForResponse(response =>
				response.request().method() === "POST" && new URL(response.url()).pathname === "/api/logout");
			await this.page.locator("#hub-logout").click();
			expect((await logoutResponse).ok()).toBe(true);
			await navigationCancelled;
		} finally {
			await this.page.unroute(navigationPattern, onNavigationRoute);
		}
		// The session really ended: nothing the restored page shows can be live private data.
		expect(await this.isSignedIn()).toBe(false);
		await this.page.evaluate(() => {
			window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted: true}));
		});
		// A page frozen after Sign out must not keep private content on screen.
		const isConcealedWhileFrozen = await this.page.locator("#hub-signed-in").isHidden();
		await this.page.evaluate(() => {
			(window as any).__hubSignOutBfcacheDocument = true;
			window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true}));
		});
		return {isConcealedWhileFrozen};
	}

	/** The restored page reloaded itself (a fresh document) instead of resuming the stale one. */
	async expectReloadedDocument (): Promise<void> {
		await expect.poll(
			() => this.page.evaluate(() => (window as any).__hubSignOutBfcacheDocument === true).catch(() => true),
			{timeout: 30_000},
		).toBe(false);
	}

	/**
	 * Click Sign out while the page's startup read matching `startupPath` is still in flight, and answer the
	 * logout with a 503 (the session stays valid). The held startup read is released only after the logout
	 * failed; later requests to it pass through, so a page that restarts can finish loading.
	 */
	async signOutFailingDuringStartup ({gotoPath, startupPath}: {gotoPath: string; startupPath: string}): Promise<void> {
		allowHubConsoleErrors(hubResourceFailure({
			status: 503,
			url: /\/api\/logout$/,
			reason: "signOutFailingDuringStartup fulfills the logout with a synthetic 503 to prove a failed Sign out that interrupted startup recovers the page.",
		}));
		const startupHold = createHoldSignal(`The startup ${startupPath} hold`, 30_000);
		let releaseStartup = () => {};
		const startupGate = new Promise<void>(resolve => { releaseStartup = resolve; });
		let isHeld = false;
		const isStartupRequest = (url: URL) => url.pathname === startupPath;
		const onStartupRoute = async (route: Route) => {
			if (isHeld || route.request().resourceType() !== "fetch" || route.request().method() !== "GET") return route.continue().catch(() => {});
			isHeld = true;
			startupHold.markHeld();
			await startupGate;
			// The page cancels the read when Sign out begins; that is the expected outcome.
			await route.continue().catch(() => {});
		};
		const onLogoutRoute = (route: Route) => route.fulfill({status: 503, contentType: "application/json", body: JSON.stringify({error: "SERVICE_UNAVAILABLE"})});
		await this.page.route(isStartupRequest, onStartupRoute);
		await this.page.route("**/api/logout", onLogoutRoute);
		try {
			await this.page.goto(gotoPath);
			await startupHold.pWaitUntilHeld();
			await expect(this.page.locator("#hub-signed-in")).toBeVisible();
			const logoutResponse = this.page.waitForResponse(response =>
				response.request().method() === "POST" && new URL(response.url()).pathname === "/api/logout");
			await this.page.locator("#hub-logout").click();
			expect((await logoutResponse).status()).toBe(503);
		} finally {
			releaseStartup();
			await this.page.unroute("**/api/logout", onLogoutRoute);
		}
		// The page restarts with the startup route still installed so a second hold cannot happen; drop it once
		// the page has had the chance to request the read again.
		await expect(this.page.locator("#hub-signed-in")).toBeVisible({timeout: 30_000});
		await this.page.unroute(isStartupRequest, onStartupRoute);
	}

	async expectSignOutFailureShown (): Promise<void> {
		await expect(this.page.locator("#hub-error")).toBeVisible({timeout: 30_000});
		await expect(this.page.locator("#hub-error")).toContainText("The campaign service is temporarily unavailable");
	}

	async expectHubStartupComplete (): Promise<void> {
		await expect(
			this.page.locator("#hub-campaign-list .hub-campaign-row, #hub-campaign-empty:not(.ve-hidden)").first(),
		).toBeVisible({timeout: 30_000});
		await this.expectAccountActionsReady();
	}

	async expectCampaignStartupComplete (): Promise<void> {
		await expect(this.page.locator("#campaign-content")).toBeVisible({timeout: 30_000});
		await expect(this.page.locator("#campaign-connection-status")).toHaveText("Live updates connected", {timeout: 30_000});
	}

	/** Suspend the private page before an out-of-tab mutation, matching persisted pagehide order. */
	async suspendForBfcache (): Promise<void> {
		await this.page.evaluate(() => {
			window.dispatchEvent(new PageTransitionEvent("pagehide", {persisted: true}));
		});
		await expect.poll(
			() => this.page.evaluate(() => (window as any).charSheet?._hubActiveCampaign?._isSuspended),
			{timeout: 10_000},
		).toBe(true);
	}

	/** Resume only after the external mutation, forcing access revalidation before realtime. */
	async resumeFromBfcache (): Promise<void> {
		await this.page.evaluate(() => {
			window.dispatchEvent(new PageTransitionEvent("pageshow", {persisted: true}));
		});
	}

	/** Campaign rules currently applied to the open character sheet, if any. */
	async getCampaignSettingsOverlay (): Promise<Record<string, unknown> | null> {
		return this.page.evaluate(() => {
			const sheet = (window as any).charSheet;
			return sheet?._state?._campaignSettingsOverlay ?? null;
		});
	}

	async getSheetCampaignId (): Promise<string | null> {
		return this.page.evaluate(() => (window as any).charSheet?._hubCampaignId ?? null);
	}

	async getActiveContextState (): Promise<string | null> {
		return this.page.evaluate(() => (window as any).charSheet?._hubActiveCampaign?.state ?? null);
	}

	// #endregion
}

export type ActiveCampaignRecord = {
	schemaVersion: number;
	accountId: string;
	campaignId: string | null;
	state: "selected" | "cleared";
	revision: number;
	updatedAt: number;
	writerId: string;
};
