import fs from "node:fs";

const pageSource = fs.readFileSync(new URL("../../../js/hub/hub-page.js", import.meta.url), "utf8");

describe("provider-label disclosure browser contract", () => {
	it("conceals labels and invalidates in-flight roster responses before refetch", () => {
		expect(pageSource).toMatch(/const concealMemberProviderLabels = \(\) => \{\s*memberProjectionGeneration\+\+;\s*liveMembers = liveMembers\.map\(stripMemberProviderLabels\);[\s\S]*?concealVisibleMemberProviderLabels\(\);/);
		expect(pageSource).toMatch(/const membersWithoutProviderLabels = members\.map\(stripMemberProviderLabels\);/);
		expect(pageSource.indexOf("let liveMembers = membersWithoutProviderLabels;"))
			.toBeLessThan(pageSource.indexOf("const pRefreshMembers = async () =>"));
		expect(pageSource).toMatch(/realtime\.on\("roster\.invalidated", \(\) => \{\s*concealMemberProviderLabels\(\);\s*queueLiveRefresh\(\);/);
		expect(pageSource).toMatch(/const refreshMemberProjectionGeneration = memberProjectionGeneration;/);
		expect(pageSource).toMatch(/memberProjectionGeneration === refreshMemberProjectionGeneration/);
		expect(pageSource).toMatch(/if \(generation !== memberProjectionGeneration \|\| isCampaignReloadRequired \|\| !navigator\.onLine\) \{\s*markMemberProjectionApplication\(\);\s*return;\s*\}\s*liveMembers = membersNxt;/);
		expect(pageSource).toMatch(/state === "reconnecting"[\s\S]*?concealMemberProviderLabels\(\);[\s\S]*?state === "syncing"[\s\S]*?concealMemberProviderLabels\(\);/);
		expect(pageSource).toMatch(/markMemberProjectionApplication = \(\) => \{\s*const campaignContent = document\.getElementById\("campaign-content"\);[\s\S]*?dataset\.memberProjectionApplication/);
		expect(pageSource).toMatch(/const concealCampaignAuthorization = \(\{isLoading = false\} = \{\}\) => \{\s*projectionAuthorizationGeneration\+\+;\s*concealMemberProviderLabels\(\);/);
		expect(pageSource).toMatch(/window\.addEventListener\("offline", \(\) => \{\s*isCampaignReloadRequired = true;\s*concealVisibleMemberProviderLabels\(\);/);
	});

	it("hides labels synchronously on consent change and limits display to fixed provider labels", () => {
		const consentHandler = /checkbox\.addEventListener\("change", async \(\) => \{([\s\S]*?)\n\t\t\t\t\}\);/.exec(pageSource)?.[1];
		expect(consentHandler).toBeDefined();
		expect(consentHandler.indexOf("pConcealProviderLabels()")).toBeGreaterThan(-1);
		expect(consentHandler.indexOf("pConcealProviderLabels()")).toBeLessThan(consentHandler.indexOf("await api.pSetProviderLabelConsent"));
		expect(pageSource).toMatch(/member\.providerLabels\.join\(", "\)/);
		expect(pageSource).toMatch(/Let campaign DMs and co-DMs see my sign-in provider labels/);
		expect(pageSource).toMatch(/Provider names only\. Hidden by default/);
		expect(pageSource).not.toMatch(/member\.(?:handle|email|subject|identityId|providerSubject)/i);
	});
});
