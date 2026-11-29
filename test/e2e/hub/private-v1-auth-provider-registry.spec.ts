import {allowHubConsoleErrors, expect, hubResourceFailure, test} from "./fixtures";
import type {Page} from "@playwright/test";
import {HubCampaignPage} from "../pages/HubCampaignPage";

const providers = [
	{slug: "github", label: "GitHub", subject: "101", handle: "hub-e2e-github"},
	{slug: "discord", label: "Discord", subject: "202", handle: "hub-e2e-discord"},
	{slug: "google", label: "Google", subject: "google-e2e-303", handle: null},
] as const;

async function getAccountSessions (page: Page) {
	const response = await page.request.get("/api/account/sessions");
	expect(response.ok()).toBe(true);
	return (await response.json()).sessions as Array<{
		id: string;
		isCurrent: boolean;
		revokedAt: string | null;
	}>;
}

// Finding: the operator panel (js/hub/hub-page.js pInitOperatorPanel) always probes the roster and learns from the
// 403 REAUTHENTICATION_REQUIRED that it must ask for reauthentication, because the session does not expose
// reauthentication freshness. Avoiding the probe needs a server API change, so operator page loads opt in here.
function allowOperatorRosterReauthenticationProbe (): void {
	allowHubConsoleErrors(hubResourceFailure({
		status: 403,
		url: /\/api\/operator\/accounts$/,
		reason: "The operator panel probes the roster before reauthentication and renders the 403 REAUTHENTICATION_REQUIRED as a Reauthenticate prompt.",
	}));
}

function allowStaleReauthenticationRejection (path: RegExp, action: string): void {
	allowHubConsoleErrors(hubResourceFailure({
		status: 403,
		url: path,
		reason: `The test ${action} without fresh reauthentication on purpose; the BFF answers 403 REAUTHENTICATION_REQUIRED and the page prompts to reauthenticate.`,
	}));
}

async function pPostCampaignWithRateBudget (page: Page, name: string) {
	const idempotencyKey = crypto.randomUUID();
	const pPost = () => page.evaluate(async ({name, idempotencyKey}) => {
		const session = await fetch("/api/session").then(response => response.json());
		const response = await fetch("/api/campaigns", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-csrf-token": session.csrfToken,
				"x-hub-protocol-version": "6",
				"idempotency-key": idempotencyKey,
			},
			body: JSON.stringify({name}),
		});
		return {status: response.status, body: await response.json(), retryAfter: response.headers.get("retry-after")};
	}, {name, idempotencyKey});
	const first = await pPost();
	if (first.status !== 429) return first;
	allowHubConsoleErrors(hubResourceFailure({
		status: 429,
		url: /\/api\/campaigns$/,
		reason: "The suite creates many campaigns quickly; this helper absorbs the creation rate limit by waiting Retry-After and resubmitting.",
	}));
	const seconds = Number(first.retryAfter);
	if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
		throw new Error(`Campaign creation returned an invalid Retry-After value: ${first.retryAfter || "<missing>"}.`);
	}
	await page.waitForTimeout(seconds * 1_000 + 250);
	return pPost();
}

function expectSingleSessionRotation ({
	before,
	after,
}: {
	before: Awaited<ReturnType<typeof getAccountSessions>>;
	after: Awaited<ReturnType<typeof getAccountSessions>>;
}) {
	const priorCurrent = before.find(session => session.isCurrent);
	const nextCurrent = after.find(session => session.isCurrent);
	expect(priorCurrent).toBeTruthy();
	expect(nextCurrent).toBeTruthy();
	expect(nextCurrent?.id).not.toBe(priorCurrent?.id);
	expect(after).toHaveLength(before.length + 1);
	expect(after.find(session => session.id === priorCurrent?.id)?.revokedAt).toBeTruthy();
}

test("publishes bounded provider metadata and accessible signed-out guidance", async ({page}) => {
	const meta = await page.request.get("/api/meta");
	expect(meta.ok()).toBe(true);
	expect(await meta.json()).toEqual(expect.objectContaining({
		protocolVersion: "7",
		capabilities: expect.arrayContaining([
			"auth.provider_registry.v1",
			"campaign.active_context.v1",
			"account.entitlements.v1",
			"account.identity_linking.v1",
			"auth.invite_admission.v1",
			"campaign.rules_policy.v1",
		]),
		authProviders: providers.map(({slug, label}) => ({
			slug,
			label,
			startPath: `/auth/${slug}/start`,
			status: "available",
		})),
	}));

	await page.goto("/hub.html");
	const signInGroup = page.getByRole("group", {name: "Sign-in providers"});
	await expect(signInGroup).toBeVisible();
	for (const provider of providers) {
		await expect(signInGroup.getByRole("link", {name: `Sign in with ${provider.label}`})).toBeVisible();
	}
	await expect(page.getByText(/New provider links will require account reauthentication/)).toBeVisible();
});

test("operator reauthentication grants and revokes campaign creation through the real stack", async ({browser, page}) => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const targetDisplayName = `Duplicate Creator Name ${Date.now()}`;
	const targetContext = await browser.newContext({ignoreHTTPSErrors: true});
	const targetPage = await targetContext.newPage();
	const duplicateContext = await browser.newContext({ignoreHTTPSErrors: true});
	const duplicatePage = await duplicateContext.newPage();
	try {
		const targetHub = new HubCampaignPage(targetPage);
		const targetSession = await targetHub.signInSynthetic({
			providerSubject: `creator-target-${Date.now()}`,
			displayName: targetDisplayName,
			secret,
			grantCampaignCreate: false,
		});
		expect(targetSession.entitlements).not.toContain("campaign:create");
		const duplicateHub = new HubCampaignPage(duplicatePage);
		const duplicateSession = await duplicateHub.signInSynthetic({
			providerSubject: `creator-duplicate-${Date.now()}`,
			displayName: targetDisplayName,
			secret,
			grantCampaignCreate: false,
		});

		allowOperatorRosterReauthenticationProbe();
		await page.goto("/hub.html");
		await page.getByRole("link", {name: "Sign in with GitHub"}).click();
		await page.waitForURL(/\/hub\.html$/);
		await expect(page.locator("#hub-operator-panel")).toBeVisible();
		await expect(page.locator("#hub-account-reauth")).toBeHidden();
		await expect(page.getByRole("button", {name: "Reauthenticate with Discord"})).toHaveCount(0);
		await expect(page.getByRole("button", {name: "Reauthenticate with Google"})).toHaveCount(0);
		const sessionsBeforeReauthentication = await getAccountSessions(page);
		await page.getByRole("button", {name: "Reauthenticate", exact: true}).click();
		await expect(page.locator("#hub-account-reauth")).toBeVisible();
		await page.getByRole("button", {name: "Reauthenticate with GitHub"}).click();
		await page.waitForURL(/\/hub\.html\?accountAction=reauthenticated$/);
		await expect(page.locator("#hub-identity-status")).toContainText(
			"Reauthentication complete. Sensitive account changes are available for five minutes.",
		);
		await expect(page.locator("#hub-account-reauth")).toBeHidden();
		expectSingleSessionRotation({
			before: sessionsBeforeReauthentication,
			after: await getAccountSessions(page),
		});

		const targetRow = page.locator("#hub-operator-account-list .hub-data-row").filter({
			hasText: targetSession.account.id,
		});
		const duplicateRow = page.locator("#hub-operator-account-list .hub-data-row").filter({
			hasText: duplicateSession.account.id,
		});
		await expect(targetRow).toBeVisible();
		await expect(duplicateRow).toBeVisible();
		await expect(targetRow).toContainText(targetDisplayName);
		await expect(duplicateRow).toContainText(targetDisplayName);
		await targetRow.getByRole("button", {name: "Grant creator"}).click();
		await expect(targetRow.getByRole("button", {name: "Revoke creator"})).toBeVisible();
		await expect(duplicateRow.getByRole("button", {name: "Grant creator"})).toBeVisible();

		await targetPage.goto("/hub.html");
		await expect(targetPage.locator("#hub-create-form")).toBeVisible();
		const created = await pPostCampaignWithRateBudget(targetPage, "Entitled Campaign");
		expect(created.status).toBe(201);
		expect(created.body.campaign.name).toBe("Entitled Campaign");

		await targetRow.getByRole("button", {name: "Revoke creator"}).click();
		await expect(targetRow.getByRole("button", {name: "Grant creator"})).toBeVisible();

		allowHubConsoleErrors(hubResourceFailure({
			status: 403,
			url: /\/api\/campaigns$/,
			reason: "After the operator revokes creator access, the test posts a campaign on purpose to prove the BFF answers 403 CAMPAIGN_CREATE_NOT_ENTITLED.",
		}));
		const denied = await pPostCampaignWithRateBudget(targetPage, "Denied Campaign");
		expect({status: denied.status, body: denied.body}).toEqual({
			status: 403,
			body: {error: "CAMPAIGN_CREATE_NOT_ENTITLED"},
		});
	} finally {
		await targetContext.close();
		await duplicateContext.close();
	}
});

for (const provider of providers.filter(({slug}) => slug !== "google")) {
	test(`${provider.label} sign-in uses the durable provider registry through the real stack`, async ({page}) => {
		if (provider.slug === "github") allowOperatorRosterReauthenticationProbe();
		const returnPath = `/hub.html?provider=${provider.slug}#auth-return`;
		await page.goto(returnPath);
		const link = page.getByRole("link", {name: `Sign in with ${provider.label}`});
		await link.focus();
		await expect(link).toBeFocused();
		await link.press("Enter");
		await page.waitForURL(`**${returnPath}`);

		const session = await page.request.get("/api/session");
		expect(session.ok()).toBe(true);
		expect(await session.json()).toEqual(expect.objectContaining({
			signedIn: true,
			account: expect.objectContaining({displayName: `Hub E2E ${provider.label}`}),
		}));
		const exported = await page.request.get("/api/account/export");
		expect(exported.ok()).toBe(true);
		const exportJson = await exported.json();
		expect(exportJson.externalIdentities).toEqual([
			expect.objectContaining({
				provider: provider.slug,
				subject: provider.subject,
				handle: provider.handle,
			}),
		]);
		expect(exportJson.sessions).toEqual(expect.arrayContaining([
			expect.objectContaining({authenticatedViaIdentityId: exportJson.externalIdentities[0].id}),
		]));
		expect(JSON.stringify(exportJson)).not.toMatch(/access.?token|refresh.?token|id.?token|code|state|pkce|nonce|email/i);

		await page.locator("#hub-logout").click();
		await page.waitForURL(/\/hub\.html$/);
		await expect(page.getByRole("group", {name: "Sign-in providers"})).toBeVisible();
		expect((await page.request.get("/api/session")).json()).resolves.toEqual({signedIn: false});
	});
}

for (const isUnavailable of [false, true]) {
	test(`account actions wait for their handlers while device rendering is ${isUnavailable ? "unavailable" : "delayed"}`, async ({page}) => {
		const hub = new HubCampaignPage(page);
		const rendering = await hub.holdAccountSessionRendering({isUnavailable});
		allowStaleReauthenticationRejection(/\/api\/account\/deletion\/request$/, "requests account deletion");
		try {
			await page.goto("/hub.html");
			await page.getByRole("link", {name: "Sign in with Discord"}).click();
			await page.waitForURL(/\/hub\.html$/);
			await rendering.blocked;
			await hub.expectAccountActionsInitializing();
			await expect(page.locator("#hub-account-reauth")).toBeHidden();
			page.on("dialog", dialog => dialog.accept("DELETE"));
			rendering.release();
			await hub.expectAccountActionsReady();
			if (isUnavailable) await hub.expectAccountInitializationError();
			await page.getByRole("button", {name: "Delete account", exact: true}).click();
			await expect(page.locator("#hub-account-reauth")).toBeVisible();
			await expect(page.getByRole("button", {name: "Reauthenticate with Discord"})).toBeVisible();
		} finally {
			await rendering.dispose();
		}
	});
}

test("ordinary accounts reauthenticate before requesting deletion", async ({page}) => {
	await page.goto("/hub.html");
	await page.getByRole("link", {name: "Sign in with Discord"}).click();
	await page.waitForURL(/\/hub\.html$/);
	await expect(page.locator("#hub-account-reauth")).toBeHidden();

	page.on("dialog", dialog => dialog.accept("DELETE"));
	const sessionsBeforeReauthentication = await getAccountSessions(page);
	allowStaleReauthenticationRejection(/\/api\/account\/deletion\/request$/, "requests account deletion");
	await page.locator("#hub-request-deletion").click();
	await expect(page.locator("#hub-account-reauth")).toBeVisible();
	await page.getByRole("button", {name: "Reauthenticate with Discord"}).click();
	await page.waitForURL(/\/hub\.html\?accountAction=delete$/);
	await expect(page.locator("#hub-identity-status")).toContainText("Reauthentication complete");
	await expect(page.locator("#hub-account-reauth")).toBeHidden();
	await expect(page.locator("#hub-request-deletion")).toBeFocused();
	expectSingleSessionRotation({
		before: sessionsBeforeReauthentication,
		after: await getAccountSessions(page),
	});
	await page.locator("#hub-request-deletion").click();
	await page.waitForURL(/\/hub\.html\?accountAction=cancel-deletion$/);
	await expect(page.getByRole("group", {name: "Sign-in providers"})).toBeVisible();
	await page.getByRole("link", {name: "Sign in with Discord"}).click();
	await expect(page.locator("#hub-account-deletion-pending")).toBeVisible();
	await expect(page.locator("#hub-deletion-reauth-status")).toContainText("Reauthentication complete");
	await page.locator("#hub-cancel-deletion").click();
	await expect(page.locator("#hub-account-active")).toBeVisible();
});

test("links a new provider to the same account, signs in through it, then unlinks with session rotation", async ({browser, page}) => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const linkedGoogleSubject = `google-linked-${Date.now()}`;
	allowOperatorRosterReauthenticationProbe();
	allowStaleReauthenticationRejection(/\/api\/account\/identities\/google\/link-intents$/, "starts linking Google");
	await page.goto("/hub.html");
	await page.getByRole("link", {name: "Sign in with GitHub"}).click();
	await page.waitForURL(/\/hub\.html$/);
	const initialSession = await page.request.get("/api/session").then(response => response.json());

	await page.getByRole("button", {name: "Link Google"}).click();
	await expect(page.getByText("Reauthenticate before linking another sign-in provider.")).toBeVisible();
	await expect(page.locator("#hub-account-reauth")).toBeVisible();
	await page.getByRole("button", {name: "Reauthenticate with GitHub"}).click();
	await page.waitForURL(/\/hub\.html\?accountAction=reauthenticated$/);
	await expect(page.locator("#hub-identity-status")).toContainText(
		"Reauthentication complete. Choose Link Google again to continue.",
	);
	await expect(page.locator("#hub-account-reauth")).toBeHidden();
	await expect(page.getByRole("button", {name: "Link Google"})).toBeFocused();
	await page.request.post("/auth/__test/google/next-subject", {
		headers: {"x-hub-test-auth": secret},
		data: {subject: linkedGoogleSubject},
	});
	await page.getByRole("button", {name: "Link Google"}).click();
	await expect(page.getByText("Sign-in method linked. Every previous device was signed out.")).toBeVisible();
	const linkedSession = await page.request.get("/api/session").then(response => response.json());
	expect(linkedSession.account.id).toBe(initialSession.account.id);

	const secondContext = await browser.newContext({ignoreHTTPSErrors: true});
	const secondPage = await secondContext.newPage();
	try {
		await secondPage.request.post("/auth/__test/google/next-subject", {
			headers: {"x-hub-test-auth": secret},
			data: {subject: linkedGoogleSubject},
		});
		await secondPage.goto("/hub.html");
		await secondPage.getByRole("link", {name: "Sign in with Google"}).click();
		await secondPage.waitForURL(/\/hub\.html$/);
		const sameAccountSession = await secondPage.request.get("/api/session").then(response => response.json());
		expect(sameAccountSession.account.id).toBe(initialSession.account.id);

		await page.getByRole("button", {name: "Reauthenticate", exact: true}).click();
		await page.getByRole("button", {name: "Reauthenticate with GitHub"}).click();
		await page.waitForURL(/\/hub\.html\?accountAction=reauthenticated$/);
		await expect(page.locator("#hub-account-reauth")).toBeHidden();
		const googleRow = page.locator("#hub-identity-list .hub-data-row").filter({hasText: "Google"});
		await googleRow.getByRole("button", {name: "Unlink"}).click();
		await expect(page.getByText("Sign-in method removed. Every other device was signed out.")).toBeVisible();
		await expect.poll(async () => (await secondPage.request.get("/api/session")).json())
			.toEqual({signedIn: false});
	} finally {
		await secondContext.close();
	}
});
test("Google first access requires and atomically redeems a campaign invite", async ({page}) => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const hub = new HubCampaignPage(page);
	await hub.signInSynthetic({
		providerSubject: "provider-invite-owner",
		displayName: "Provider Invite Owner",
		secret,
	});
	const campaignName = "Provider Invite Admission";
	const campaignId = await hub.createCampaign(campaignName);
	const inviteToken = await hub.createInviteViaApi(campaignId);

	await page.goto("/hub.html");
	await page.locator("#hub-logout").click();
	await page.waitForURL(/\/hub\.html$/);
	await expect(page.locator("#hub-signed-out")).toBeVisible();
	await expect(page.getByRole("group", {name: "Sign-in providers"})).toBeVisible();
	await page.goto(`/hub.html?flow=first-access#invite=${encodeURIComponent(inviteToken)}`);
	const signInGroup = page.getByRole("group", {name: "Sign-in providers"});
	await expect(signInGroup).toBeVisible();
	await signInGroup.getByRole("button", {name: "Sign in with Google"}).click();
	await page.waitForURL(/\/hub\.html$/);

	const session = await page.request.get("/api/session");
	expect(session.ok()).toBe(true);
	expect(await session.json()).toEqual(expect.objectContaining({
		signedIn: true,
		account: expect.objectContaining({displayName: "Hub E2E Google"}),
	}));
	const campaign = await page.request.get(`/api/campaigns/${campaignId}`);
	expect(campaign.ok()).toBe(true);
	expect(await campaign.json()).toEqual(expect.objectContaining({
		campaign: expect.objectContaining({
			id: campaignId,
			name: campaignName,
			role: "player",
			status: "active",
		}),
	}));
	const exported = await page.request.get("/api/account/export");
	expect(exported.ok()).toBe(true);
	expect((await exported.json()).externalIdentities).toEqual([
		expect.objectContaining({
			provider: "google",
			subject: "google-e2e-303",
			handle: null,
		}),
	]);
});

test("session expiry offers only currently available sign-in providers", async ({page}) => {
	const secret = process.env.HUB_TEST_AUTH_SECRET;
	if (!secret) throw new Error("HUB_TEST_AUTH_SECRET is required.");
	const hub = new HubCampaignPage(page);
	await hub.signInSynthetic({
		providerSubject: "provider-expiry-dm",
		displayName: "Provider Expiry DM",
		secret,
	});
	const campaignId = await hub.createCampaign("Provider Expiry Recovery");

	await page.route("**/api/meta", route => route.fulfill({
		status: 200,
		contentType: "application/json",
		body: JSON.stringify({
			authProviders: providers.map(provider => ({
				slug: provider.slug,
				label: provider.label,
				startPath: `/auth/${provider.slug}/start`,
				status: provider.slug === "github" ? "configuration_error" : "available",
			})),
		}),
	}));
	allowHubConsoleErrors(hubResourceFailure({
		status: 401,
		url: new RegExp(`/api/campaigns/${campaignId}/invites$`),
		reason: "The test answers the invite POST with a synthetic 401 AUTH_REQUIRED to simulate session expiry.",
	}));
	await page.route(`**/api/campaigns/${campaignId}/invites`, route => {
		if (route.request().method() !== "POST") return route.continue();
		return route.fulfill({
			status: 401,
			contentType: "application/json",
			body: JSON.stringify({error: "AUTH_REQUIRED"}),
		});
	});

	const people = page.locator(".hub-disclosure").filter({
		has: page.locator(":scope > summary").filter({hasText: "People and invitations"}),
	});
	await people.locator(":scope > summary").click();
	await page.locator("#campaign-invite-form button[type='submit']").click();

	const signInGroup = page.getByRole("group", {name: "Sign-in providers"});
	await expect(signInGroup).toBeVisible();
	await expect(signInGroup.getByRole("link", {name: "Sign in with GitHub"})).toHaveCount(0);
	await expect(signInGroup.getByRole("link", {name: "Sign in with Discord"})).toBeVisible();
	await expect(signInGroup.getByRole("link", {name: "Sign in with Google"})).toBeVisible();
	await expect(page.getByText("One sign-in provider is temporarily unavailable.")).toBeVisible();
	await expect(page.locator("#hub-signed-in")).toBeVisible();
	await expect(page.locator("#campaign-content")).toBeVisible();
	await expect(page.locator("#campaign-name")).toHaveText("Provider Expiry Recovery");
	await expect(page.locator("#campaign-connection-status")).toHaveText("Signed out · data is read only");
	await expect(page.locator("#campaign-invite-form button[type='submit']")).toBeDisabled();
	await expect(page.locator("#hub-logout")).toBeEnabled();
});
