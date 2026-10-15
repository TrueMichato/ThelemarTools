import {projectConsentedProviderLabels} from "../../../server/src/account-identities.js";

const providerMetadata = [
	{slug: "github", label: "GitHub", status: "available", startPath: "/auth/github/start"},
	{slug: "discord", label: "Discord", status: "disabled", startPath: "/auth/discord/start"},
];

describe("Hub provider-label disclosure projection", () => {
	it("keeps disabled consent indistinguishable from no linked identities without reading identity data", () => {
		expect(projectConsentedProviderLabels({
			enabled: false,
			identities: null,
			providerMetadata: null,
		})).toBeNull();
		expect(projectConsentedProviderLabels({
			enabled: true,
			identities: [],
			providerMetadata,
		})).toBeNull();
	});

	it("projects only fixed provider labels, independent of provider availability", () => {
		const result = projectConsentedProviderLabels({
			enabled: true,
			identities: [
				{
					id: "identity-id",
					accountId: "account-id",
					provider: "discord",
					subject: "private-subject",
					handle: "private-handle",
				},
				{id: "another-id", provider: "github", subject: "another-private-subject"},
			],
			providerMetadata,
		});

		expect(result).toEqual(["Discord", "GitHub"]);
		expect(JSON.stringify(result)).not.toMatch(/identity-id|account-id|private-subject|private-handle/);
	});

	it("fails closed for unknown identity providers instead of exposing provider metadata", () => {
		expect(() => projectConsentedProviderLabels({
			enabled: true,
			identities: [{provider: "unregistered", subject: "private-subject"}],
			providerMetadata,
		})).toThrow("External identity provider is not registered.");
	});

	it("rejects invalid consent and ambiguous registry input", () => {
		expect(() => projectConsentedProviderLabels({
			enabled: null,
			identities: [],
			providerMetadata,
		})).toThrow("Provider-label consent must be boolean.");
		expect(() => projectConsentedProviderLabels({
			enabled: true,
			identities: [],
			providerMetadata: [...providerMetadata, {slug: "github", label: "Other"}],
		})).toThrow("Provider-label registry metadata is ambiguous.");
	});
});
