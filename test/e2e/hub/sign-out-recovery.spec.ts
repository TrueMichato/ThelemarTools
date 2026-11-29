import {expect, test} from "./fixtures";
import type {BrowserContext} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

async function pCloseContext (context: BrowserContext): Promise<void> {
	await Promise.race([
		context.close().catch(() => undefined),
		new Promise<void>(resolve => setTimeout(resolve, 5_000)),
	]);
}

/**
 * Sign out fences every Hub client in the document while the logout is in flight. A page the fence left
 * behind must recover: one restored from the back/forward cache after Sign out reloads into the signed-out
 * view instead of showing stale private data as live, and one whose startup a failed Sign out interrupted
 * finishes loading and still explains the failure.
 *
 * The restore is dispatched in place (persisted `pagehide`/`pageshow`, as the browser fires them) because the
 * harness's Chromium does not put these pages into the back/forward cache on a real Back
 * (`BrowsingInstanceNotSwapped`). Startup is interrupted on hub.html: campaign.html only shows Sign out once
 * its startup has finished.
 */
test.describe("hub sign-out recovery", () => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	const contextOptions = {
		baseURL: process.env.HUB_E2E_ORIGIN || "https://localhost:8443",
		ignoreHTTPSErrors: true,
	};

	test.beforeEach(() => {
		if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	});

	test("a campaign page restored from the back/forward cache after Sign out reloads signed out", async ({browser}) => {
		test.setTimeout(120_000);
		const context = await browser.newContext(contextOptions);
		try {
			const hub = new HubCampaignPage(await context.newPage());
			await hub.signInSynthetic({providerSubject: "sign-out-bfcache-dm", displayName: "Sign-out BFCache DM", secret: secret!});
			const campaignId = await hub.createCampaign("Sign-out BFCache E2E");
			await hub.gotoCampaign(campaignId);
			await hub.expectCampaignStartupComplete();

			const {isConcealedWhileFrozen} = await hub.signOutAndRestoreFromBfcacheInPlace();

			await hub.expectReloadedDocument();
			await hub.expectSignedOutView();
			await expect(hub.page.locator("#campaign-content")).toBeHidden();
			expect(isConcealedWhileFrozen).toBe(true);
		} finally {
			await pCloseContext(context);
		}
	});

	test("the hub page restored from the back/forward cache after Sign out reloads signed out", async ({browser}) => {
		test.setTimeout(120_000);
		const context = await browser.newContext(contextOptions);
		try {
			const hub = new HubCampaignPage(await context.newPage());
			await hub.signInSynthetic({providerSubject: "sign-out-bfcache-hub", displayName: "Sign-out BFCache Hub", secret: secret!});
			await hub.gotoHub();
			await hub.expectAccountActionsReady();

			const {isConcealedWhileFrozen} = await hub.signOutAndRestoreFromBfcacheInPlace();

			await hub.expectReloadedDocument();
			await hub.expectSignedOutView();
			expect(isConcealedWhileFrozen).toBe(true);
		} finally {
			await pCloseContext(context);
		}
	});

	test("a failed Sign out that interrupted hub startup finishes loading and keeps the failure visible", async ({browser}) => {
		test.setTimeout(120_000);
		const context = await browser.newContext(contextOptions);
		try {
			const hub = new HubCampaignPage(await context.newPage());
			await hub.signInSynthetic({providerSubject: "sign-out-hub-startup", displayName: "Sign-out Hub Startup", secret: secret!});

			// The campaign roster read is awaited by the rest of hub startup, so cancelling it stops startup.
			await hub.signOutFailingDuringStartup({gotoPath: "/hub.html", startupPath: "/api/campaigns"});

			await hub.expectHubStartupComplete();
			await hub.expectSignOutFailureShown();
			expect(await hub.isSignedIn()).toBe(true);
		} finally {
			await pCloseContext(context);
		}
	});
});
